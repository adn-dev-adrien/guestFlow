// emailLogModel.purgeRealizedStays — rolling-window cleanup.
// See specs/emails/email-history-rolling-window.md §3 rule 3 — the single cutoff of rule 1 (arrival + 3 days,
// computed in SQLite, never trusted from the client) is what these tests pin.

const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, reservation } = require('./testDb');

const { buildModel } = require('../domains/emails/models/emailLogModel');

function fresh() {
  const db = testDb();
  return { db, model: buildModel(db) };
}

function addReservation(db, id, startDate) {
  reservation(db, { id, kind: 'reservation', startDate, endDate: startDate });
}
// Written before every arrival: the arrival is what the window counts from (rule 9).
function addLog(db, model, reservationId) {
  const row = model.insert({ templateId: null, reservationId, status: 'sent', renderedSubject: 'S', renderedBody: 'B' });
  db.prepare("UPDATE email_log SET sentAt = '2026-06-01 08:00:00' WHERE id = ?").run(row.id);
}
const idsLeft = (db) => db.prepare('SELECT reservationId FROM email_log ORDER BY reservationId').all().map((r) => r.reservationId);

test('purgeRealizedStays: removes past-window + orphan rows, keeps in-window (incl. arrival+3)', () => {
  const { db, model } = fresh();
  addReservation(db, 300, '2026-06-25'); // future → keep
  addReservation(db, 301, '2026-06-15'); // arrival+3 == today (2026-06-18) → keep (boundary)
  addReservation(db, 302, '2026-06-14'); // arrival+4 < today → purge
  // 999 has no reservation → orphan → purge
  [300, 301, 302, 999].forEach((rid) => addLog(db, model, rid));

  const removed = model.purgeRealizedStays('2026-06-18');
  assert.equal(removed, 2, 'past-window (302) + orphan (999) removed');
  assert.deepEqual(idsLeft(db), [300, 301]);
});

test('purgeRealizedStays: idempotent — a second run removes nothing', () => {
  const { db, model } = fresh();
  addReservation(db, 302, '2026-06-14');
  addLog(db, model, 302);
  assert.equal(model.purgeRealizedStays('2026-06-18'), 1);
  assert.equal(model.purgeRealizedStays('2026-06-18'), 0);
});

test('purgeRealizedStays: keeps everything when all stays are current', () => {
  const { db, model } = fresh();
  addReservation(db, 300, '2026-07-01');
  addReservation(db, 301, '2026-06-20');
  addLog(db, model, 300);
  addLog(db, model, 301);
  assert.equal(model.purgeRealizedStays('2026-06-18'), 0);
  assert.deepEqual(idsLeft(db), [300, 301]);
});

test('purgeRealizedStays: multiple log rows for the same past reservation are all removed', () => {
  const { db, model } = fresh();
  addReservation(db, 302, '2026-06-10');
  addLog(db, model, 302);
  addLog(db, model, 302);
  addLog(db, model, 302);
  assert.equal(model.purgeRealizedStays('2026-06-18'), 3);
  assert.equal(idsLeft(db).length, 0);
});
