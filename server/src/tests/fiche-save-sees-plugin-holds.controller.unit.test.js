// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 40 (RR2-4, loop round 2) — through the controller's own
// `refuseSessionConflict` (the check the fiche create and update both run): a live hold of the hourly-resources plugin answers
// 409 RESOURCE_SLOT_TAKEN, an expired one does not.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { __test } = require('../domains/reservations/controllers/reservationsController');

const DAY = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
const inMinutes = (n) => new Date(Date.now() + n * 60000).toISOString();

db.exec(`CREATE TABLE IF NOT EXISTS resource_booking_holds (id INTEGER PRIMARY KEY AUTOINCREMENT, resourceId INTEGER NOT NULL, date TEXT NOT NULL,
  startTime TEXT NOT NULL, endTime TEXT NOT NULL, ref TEXT NOT NULL, expiresAt TEXT NOT NULL, releasedAt TEXT, createdAt TEXT NOT NULL)`);
const RESOURCE = db.prepare("INSERT INTO resources (name, price, priceType, quantity) VALUES ('Bain', 30, 'per_hour', 1)").run().lastInsertRowid;
const hold = (expiresAt) => db.prepare(
  "INSERT INTO resource_booking_holds (resourceId, date, startTime, endTime, ref, expiresAt, createdAt) VALUES (?, ?, '14:00', '16:00', 'site-session:1', ?, ?)",
).run(RESOURCE, DAY, expiresAt, inMinutes(-1));
const attempt = (reservationId) => {
  const out = { status: 200, body: null };
  const res = { status(code) { out.status = code; return this; }, json(body) { out.body = body; return this; } };
  const ok = __test.refuseSessionConflict(res, [{ resourceId: RESOURCE, sessions: [{ date: DAY, start: '14:00', end: '15:00' }] }], reservationId);
  return { ok, ...out };
};

test('a live plugin hold makes the fiche create and update refuse the slot with 409 RESOURCE_SLOT_TAKEN', () => {
  const holdId = hold(inMinutes(10)).lastInsertRowid;
  for (const reservationId of [null, 7]) {
    const result = attempt(reservationId);
    assert.equal(result.ok, false);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, 'RESOURCE_SLOT_TAKEN');
  }
  db.prepare('DELETE FROM resource_booking_holds WHERE id = ?').run(holdId);
});

test('an expired hold lets the same session through', () => {
  hold(inMinutes(-5));
  assert.equal(attempt(null).ok, true);
});
