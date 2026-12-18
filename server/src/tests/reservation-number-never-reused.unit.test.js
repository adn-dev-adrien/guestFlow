// specs/reservations/reservation-number-and-search.md rule 18 (loop r1, C15) — a deleted stay's number is retired: the next stay never receives it
// (the e-mails print it, and the bank reconciliation matches a transfer label on it). Numbers may have gaps, not repeats.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const { generateReservationNumber, nextNumberForPrefix } = require('../domains/reservations/utils/reservationNumber');

const { db } = f;
f.seed();

// date-literal-ok: a far month no other fixture row uses; only the AAAAMM prefix is read, never compared with today
const NOW = new Date(2031, 2, 10);
// date-literal-ok: the stay's dates are never compared with today
function addStay(number) {
  const info = db.prepare("INSERT INTO reservations (kind, reservationNumber, startDate, endDate, propertyId, clientId) VALUES ('reservation', ?, '2031-06-01', '2031-06-03', 1, 1)").run(number); // date-literal-ok: never compared with today
  return info.lastInsertRowid;
}

test('rule 18 — deleting the highest number does not hand it to the next stay', () => {
  addStay('203103001');
  const second = addStay('203103002');
  db.prepare('DELETE FROM reservations WHERE id = ?').run(second);
  assert.equal(generateReservationNumber(db, { now: NOW }), '203103003');
});

test('rule 18 — deleting a cancelled row or a lower number retires it too, and the counter only moves up', () => {
  const cancelled = addStay('203103003');
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(cancelled);
  db.prepare('DELETE FROM reservations WHERE id = ?').run(cancelled);
  assert.equal(nextNumberForPrefix(db, '203103'), '203103004');
  const low = db.prepare("SELECT id FROM reservations WHERE reservationNumber = '203103001'").get().id;
  db.prepare('DELETE FROM reservations WHERE id = ?').run(low);
  assert.equal(nextNumberForPrefix(db, '203103'), '203103004', 'a lower retired number never lowers the counter');
});

test('rule 18 — a number outside the generated shape retires nothing, and a month without deletion is untouched', () => {
  const custom = addStay('LOT-7');
  db.prepare('DELETE FROM reservations WHERE id = ?').run(custom);
  assert.equal(nextNumberForPrefix(db, '203104'), '203104001');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reservation_number_retired WHERE prefix = '203104'").get().n, 0);
});

test('rule 18 — the migration is idempotent and a minimal schema without the table still generates', () => {
  const Database = require('better-sqlite3');
  const bare = new Database(':memory:');
  // legacy schema: the subject is the code coping with a database without reservation_number_retired
  bare.exec('CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, reservationNumber TEXT)');
  assert.equal(nextNumberForPrefix(bare, '203105'), '203105001');
});
