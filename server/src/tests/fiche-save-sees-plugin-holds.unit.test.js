// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 40 (rule 28 « including the fiche save », RR2-4, loop round 2) and
// specs/gift-vouchers/gift-voucher-campaigns.md rule 29 — the slot a site visitor or a « Mon bain » recipient holds for 15 minutes while paying
// is occupied for the fiche save too: no plugin declares it through `resourceHolds`, so the core reads the plugin's own table.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { firstSessionConflict, sessionKey } = require('../domains/catalogue/utils/resourceSessionConflicts');
const { buildModel } = require('../domains/catalogue/models/resourceOtherUsesModel');

const BATH = 2;
const NOW = new Date();
const DAY = new Date(NOW.getTime() + 9 * 86400000).toISOString().slice(0, 10);
const inMinutes = (n) => new Date(NOW.getTime() + n * 60000).toISOString();

function freshDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'reservation');
    CREATE TABLE resources (id INTEGER PRIMARY KEY, quantity INTEGER DEFAULT 1, turnoverMinutes INTEGER DEFAULT 0);
    CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER, sessions TEXT, PRIMARY KEY (reservationId, resourceId));
    CREATE TABLE resource_booking_holds (id INTEGER PRIMARY KEY, resourceId INTEGER, date TEXT, startTime TEXT, endTime TEXT, ref TEXT,
      expiresAt TEXT, releasedAt TEXT, createdAt TEXT);
  `);
  db.prepare('INSERT INTO resources (id, quantity) VALUES (?, 1)').run(BATH);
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
  db.prepare('INSERT INTO reservations (id) VALUES (7)').run();
  db.prepare('INSERT INTO reservation_resources VALUES (7, ?, ?)').run(BATH, JSON.stringify(SESSION));
  hold(db);
  assert.equal(check(db, SESSION, 7), null);
});

test('without the plugin table nothing is read', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT)');
  assert.deepEqual(buildModel(db, { holds: () => [], now: () => NOW }).occupiedOn({ resourceId: BATH, date: DAY }), []);
});
