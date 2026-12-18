// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 40 (rule 28 « including the fiche save », RR2-4, loop round 2) and
// specs/gift-vouchers/gift-voucher-campaigns.md rule 29 — the slot a site visitor or a « Mon bain » recipient holds for 15 minutes while paying
// is occupied for the fiche save too: no plugin declares it through `resourceHolds`, so the core reads the plugin's own table.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, reservation } = require('./testDb');

const { firstSessionConflict, sessionKey } = require('../domains/catalogue/utils/resourceSessionConflicts');
const { buildModel } = require('../domains/catalogue/models/resourceOtherUsesModel');

const BATH = 2;
const NOW = new Date();
const DAY = new Date(NOW.getTime() + 9 * 86400000).toISOString().slice(0, 10);
const inMinutes = (n) => new Date(NOW.getTime() + n * 60000).toISOString();

function freshDb() {
  const db = testDb();
  // The plugin's own table (hourly-resources), not a core one.
  db.exec(`
    CREATE TABLE resource_booking_holds (id INTEGER PRIMARY KEY, resourceId INTEGER, date TEXT, startTime TEXT, endTime TEXT, ref TEXT,
      expiresAt TEXT, releasedAt TEXT, createdAt TEXT);
  `);
  insertRow(db, 'resources', { id: BATH, name: 'Bain', quantity: 1 });
  return db;
}
const hold = (db, { expiresAt = inMinutes(10), releasedAt = null } = {}) => db.prepare(
  "INSERT INTO resource_booking_holds (resourceId, date, startTime, endTime, ref, expiresAt, releasedAt) VALUES (?, ?, '14:00', '16:00', 'site-session:1', ?, ?)",
).run(BATH, DAY, expiresAt, releasedAt);

function check(db, sessions, reservationId = null) {
  const model = buildModel(db, { holds: () => [], now: () => NOW });
  return firstSessionConflict([{ resourceId: BATH, sessions }], () => 1, {
    occupiedOn: (resourceId, date) => model.occupiedOn({ resourceId, date, excludeReservationId: reservationId }),
    turnoverOf: (resourceId) => model.turnoverOf(resourceId),
    storedOf: (resourceId) => new Set(model.storedSessions({ reservationId, resourceId }).map((s) => sessionKey(s.date, s.start, s.end))),
  });
}
const SESSION = [{ date: DAY, start: '14:00', end: '15:00' }];

test('a live hold of the plugin refuses a new fiche session on its slot', () => {
  const db = freshDb();
  hold(db);
  assert.ok(check(db, SESSION));
  assert.ok(check(db, SESSION, 7));
});

test('an expired or released hold blocks nothing', () => {
  const db = freshDb();
  hold(db, { expiresAt: inMinutes(-1) });
  hold(db, { releasedAt: inMinutes(-10) });
  assert.equal(check(db, SESSION), null);
});

test('a stored session overlapping a later hold stays exempt', () => {
  const db = freshDb();
  reservation(db, { id: 7 });
  insertRow(db, 'reservation_resources', { reservationId: 7, resourceId: BATH, sessions: JSON.stringify(SESSION) });
  hold(db);
  assert.equal(check(db, SESSION, 7), null);
});

test('without the plugin table nothing is read', () => {
  const db = testDb();
  assert.deepEqual(buildModel(db, { holds: () => [], now: () => NOW }).occupiedOn({ resourceId: BATH, date: DAY }), []);
});
