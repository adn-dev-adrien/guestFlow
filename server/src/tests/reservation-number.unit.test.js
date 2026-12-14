// Reservation number generation (specs/reservations/reservation-number-and-search.md §3). Format: AAAAMM### (no separators).

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { monthPrefix, nextNumberForPrefix, generateReservationNumber } = require('../domains/reservations/utils/reservationNumber');

function freshDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'reservation',
      reservationNumber TEXT,
      devisNumber TEXT,
      createdAt TEXT,
      updatedAt TEXT
    );
  `);
  return db;
}

test('monthPrefix: slices a stored ISO/SQLite string, formats a Date locally (no separators)', () => {
  assert.equal(monthPrefix('2026-06-18 12:30:00'), '202606');
  assert.equal(monthPrefix('2026-11-02T08:00:00.000Z'), '202611');
  const d = new Date(2026, 0, 5); // local January
  assert.equal(monthPrefix(d), '202601');
});

test('generateReservationNumber: first of the month → AAAAMM001', () => {
  const db = freshDb();
  assert.equal(generateReservationNumber(db, { now: new Date(2026, 5, 1) }), '202606001');
});

test('generateReservationNumber: increments past the current max for the month', () => {
  const db = freshDb();
  db.prepare("INSERT INTO reservations (kind, reservationNumber) VALUES ('reservation', '202606001')").run();
  db.prepare("INSERT INTO reservations (kind, reservationNumber) VALUES ('reservation', '202606002')").run();
  assert.equal(generateReservationNumber(db, { now: new Date(2026, 5, 15) }), '202606003');
});

test('generateReservationNumber: resets the counter on a new month', () => {
  const db = freshDb();
  db.prepare("INSERT INTO reservations (kind, reservationNumber) VALUES ('reservation', '202606009')").run();
  assert.equal(generateReservationNumber(db, { now: new Date(2026, 6, 1) }), '202607001');
});

// specs/reservations/reservation-number-and-search.md rule 7 — devis numbering is untouched.
test('generateReservationNumber: independent from devisNumber', () => {
  const db = freshDb();
  // A devis (still AAAA-MM-### in its own column) must NOT influence the reservation sequence.
  db.prepare("INSERT INTO reservations (kind, devisNumber) VALUES ('devis', '2026-06-005')").run();
  assert.equal(generateReservationNumber(db, { now: new Date(2026, 5, 1) }), '202606001');
});

test('nextNumberForPrefix: handles a >9 counter (zero-padded lexical sort holds)', () => {
  const db = freshDb();
  for (let i = 1; i <= 12; i += 1) {
    db.prepare("INSERT INTO reservations (kind, reservationNumber) VALUES ('reservation', ?)")
      .run(`202606${String(i).padStart(3, '0')}`);
  }
  assert.equal(nextNumberForPrefix(db, '202606'), '202606013');
});

