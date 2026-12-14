// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the sessions of a resource line are written through SDK services: the first
// line of a resource takes the set and a later one is emptied (specs/pricing/pricing-components.md rule 85), a tick lands on its own line. `reservation_resources` stays the
// reservations owner's table: the core writes its rows, the plugin only its `sessions` column.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sdk = require('../../sdk');

function database({ lines = true } = {}) {
  const db = new Database(':memory:');
  db.exec(lines
    ? "CREATE TABLE reservation_resources (lineId INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, resourceId INTEGER, sessions TEXT)"
    : 'CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER, sessions TEXT)');
  const insert = db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (?, ?, ?)');
  insert.run(1, 5, '[{"date":"2026-12-20","start":"18:00"}]'); // date-literal-ok: fixture data written and read back, never compared with today
  insert.run(1, 5, '[{"date":"2026-12-21","start":"18:00"}]'); // date-literal-ok: fixture data written and read back, never compared with today
  insert.run(1, 6, '[{"date":"2026-12-22","start":"10:00"}]'); // date-literal-ok: fixture data written and read back, never compared with today
  return db;
}
const sessionsOf = (db) => db.prepare('SELECT reservationId, resourceId, sessions FROM reservation_resources ORDER BY rowid').all().map((r) => r.sessions);

test('rule 7: replaceSessionsOfResource gives the set to the first line and empties the later ones, leaving other resources alone', () => {
  const db = database();
  sdk.core.reservations.replaceSessionsOfResource(db, 1, 5, '[{"date":"2026-12-24","start":"17:00"}]'); // date-literal-ok: fixture data written and read back, never compared with today
  assert.deepEqual(sessionsOf(db), ['[{"date":"2026-12-24","start":"17:00"}]', '[]', '[{"date":"2026-12-22","start":"10:00"}]']); // date-literal-ok: fixture data written and read back, never compared with today
});

test('rule 7: without line ids the set goes to every row of the resource, as the raw statement did', () => {
  const db = database({ lines: false });
  sdk.core.reservations.replaceSessionsOfResource(db, 1, 5, '[]');
  assert.deepEqual(sessionsOf(db), ['[]', '[]', '[{"date":"2026-12-22","start":"10:00"}]']); // date-literal-ok: fixture data written and read back, never compared with today
});

test('rule 7: setSessionsOfLine writes one line by id, or the resource rows when there is no line id', () => {
  const db = database();
  sdk.core.reservations.setSessionsOfLine(db, { lineId: 2, reservationId: 1, resourceId: 5 }, '[{"done":true}]');
  assert.deepEqual(sessionsOf(db), ['[{"date":"2026-12-20","start":"18:00"}]', '[{"done":true}]', '[{"date":"2026-12-22","start":"10:00"}]']); // date-literal-ok: fixture data written and read back, never compared with today
  sdk.core.reservations.setSessionsOfLine(db, { lineId: undefined, reservationId: 1, resourceId: 6 }, '[]');
  assert.equal(sessionsOf(db)[2], '[]');
});

test('rule 7: the write runs inside the caller transaction', () => {
  const db = database();
  assert.throws(() => db.transaction(() => {
    sdk.core.reservations.replaceSessionsOfResource(db, 1, 5, '[]');
    throw new Error('refused');
  })(), /refused/);
  assert.equal(sessionsOf(db)[0], '[{"date":"2026-12-20","start":"18:00"}]'); // date-literal-ok: fixture data written and read back, never compared with today
});
