// specs/platforms/ical-cancellation-approval.md rules 11 and 14 (2026-10-27 spec review) — approving an iCal
// cancellation deletes the stay, and its history (the « Suppression iCal approuvée » row first) must
// survive: `reservation_history` no longer cascades with `reservations`. Rule 15: without the foreign
// key, every delete path (the operator's, the iCal clean-up, a devis) leaves the rows behind by design.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-history-outlives-')), 'g.db');
const db = require('../database');
const icalCancellationModel = require('../domains/calendar/models/icalCancellationModel');

test('the booted schema keeps no foreign key from reservation_history to reservations', () => {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_list(reservation_history)').all().filter((fk) => fk.table === 'reservations'), []);
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'reservation_history'").all().map((i) => i.name);
  assert.ok(indexes.includes('idx_reservation_history_reservationId'));
});

test('approving an iCal cancellation keeps every history row of the deleted stay', () => {
  const pid = db.prepare("INSERT INTO properties (name, maxGuests) VALUES ('Gîte', 6)").run().lastInsertRowid;
  const cid = db.prepare("INSERT INTO clients (firstName, lastName) VALUES ('Jean', 'Dupont')").run().lastInsertRowid;
  const sid = db.prepare(`INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel)
    VALUES (?, 'Airbnb', 'https://example.test/a.ics', 'airbnb', 'Airbnb')`).run(pid).lastInsertRowid;
  const rid = db.prepare(`INSERT INTO reservations (clientId, kind, propertyId, startDate, endDate, platform, sourceType)
    VALUES (?, 'reservation', ?, '2027-07-10', '2027-07-13', 'Airbnb', 'ical')`).run(cid, pid).lastInsertRowid;
  db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'create', '[]')").run(rid);
  const alertId = db.prepare('INSERT INTO ical_cancellation_alerts (reservationId, sourceId, eventUid) VALUES (?, ?, ?)')
    .run(rid, sid, 'E1').lastInsertRowid;

  const result = icalCancellationModel.buildModel(db).approve(alertId);

  assert.equal(result.outcome, 'approved');
  assert.equal(db.prepare('SELECT 1 FROM reservations WHERE id = ?').get(rid), undefined);
  const history = db.prepare('SELECT eventType, changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id').all(rid);
  assert.deepEqual(history.map((h) => h.eventType), ['create', 'delete']);
  assert.match(history[1].changedFields, /Suppression iCal approuvée/);
});
