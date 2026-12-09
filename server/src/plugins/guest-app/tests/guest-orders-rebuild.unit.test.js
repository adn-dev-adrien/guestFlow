// specs/guest-app/guest-app-bath-session-access.md §5 data model and §7 — the `guest_orders` and `guest_sessions` rebuilds of « Mon bain »: every existing row survives unchanged, the
// indexes and the id counter are kept, a booking's order carries no reservation, and a second run changes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { MIGRATIONS } = require('../migrations');

const BEFORE = MIGRATIONS.filter((m) => !['guest_bath_session_v10', 'guest_demo_bath_v11'].includes(m.name)).filter((m) => m.name !== 'guest_orders_counter_floor_v5' && m.name !== 'establishment_shared_facts_v1');
const REBUILD = MIGRATIONS.find((m) => m.name === 'guest_bath_session_v10');

function productionLike() {
  const db = new Database(':memory:');
  BEFORE.forEach((m) => m.up(db));
  const order = db.prepare(`INSERT INTO guest_orders (reservationId, sessionId, payment, status, linesJson, total, deliverAt, createdAt, clientKey, collectAt, cancelledAt, cancelReason, amendmentsJson)
    VALUES (?, ?, ?, ?, '[{"kind":"option","id":1}]', ?, ?, '2026-11-02T10:00:00Z', ?, ?, ?, ?, ?)`); // date-literal-ok — migration fixture: historical values the code under test copies, never compares with today
  order.run(10, 1, 'note', 'confirmed', 12.5, '2026-11-02T18:00:00Z', 'k1', 'departure', null, null, null); // date-literal-ok — migration fixture: historical values
  order.run(11, 2, 'card', 'paid', 30, null, null, 'arrival', null, null, '[{"x":1}]');
  order.run(12, 3, 'card', 'cancelled', 8, null, 'k3', 'departure', '2026-11-03', 'stay', null); // date-literal-ok — migration fixture: historical values
  db.prepare('DELETE FROM guest_orders WHERE id = 3').run();
  db.prepare("INSERT INTO guest_sessions (tokenHash, propertyId, reservationId, mode, origin, stayLinkId, createdAt, lastSeenAt, expiresAt) VALUES ('h1', 4, 10, 'stay', 'link', 7, '2026-11-01', '2026-11-01', '2026-11-09'), ('h2', 4, NULL, 'visitor', 'poster', NULL, '2026-11-01', '2026-11-01', '2026-11-02')").run(); // date-literal-ok — migration fixture: historical values
  return db;
}

const snapshot = (db, table) => db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();

test('data model: every guest order and session row survives the rebuild unchanged, with its id', () => {
  const db = productionLike();
  const orders = snapshot(db, 'guest_orders');
  const sessions = snapshot(db, 'guest_sessions');
  REBUILD.up(db);
  assert.deepEqual(snapshot(db, 'guest_orders').map(({ resourceBookingId, ...row }) => row), orders);
  assert.deepEqual(snapshot(db, 'guest_sessions').map(({ resourceBookingId, ...row }) => row), sessions);
  assert.ok(snapshot(db, 'guest_orders').every((row) => row.resourceBookingId === null));
});

test('data model: the indexes and the id counter (a deleted last order) are kept', () => {
  const db = productionLike();
  REBUILD.up(db);
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'guest_orders'").all().map((r) => r.name);
  ['idx_guest_orders_reservation', 'idx_guest_orders_booking', 'idx_guest_orders_client_key', 'idx_guest_orders_held', 'idx_guest_orders_status'].forEach((n) => assert.ok(names.includes(n), n));
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_guest_sessions_expiry'").get());
  const { lastInsertRowid } = db.prepare("INSERT INTO guest_orders (resourceBookingId, payment, status, linesJson, createdAt) VALUES (5, 'note', 'confirmed', '[]', 'now')").run();
  assert.equal(Number(lastInsertRowid), 4, 'the deleted order 3 is never reused');
});

test('data model: an order of a booking has no reservation, a session of a booking has no lodging, and the new modes are accepted', () => {
  const db = productionLike();
  REBUILD.up(db);
  db.prepare("INSERT INTO guest_orders (reservationId, resourceBookingId, payment, status, linesJson, createdAt) VALUES (NULL, 9, 'note', 'confirmed', '[]', 'now')").run();
  ['before', 'session', 'ended'].forEach((mode, i) => db.prepare("INSERT INTO guest_sessions (tokenHash, propertyId, resourceBookingId, mode, origin, createdAt, lastSeenAt, expiresAt) VALUES (?, NULL, 9, ?, 'link', 'n', 'n', 'n')").run(`t${i}`, mode));
  assert.throws(() => db.prepare("INSERT INTO guest_sessions (tokenHash, propertyId, mode, origin, createdAt, lastSeenAt, expiresAt) VALUES ('x', 1, 'nope', 'link', 'n', 'n', 'n')").run(), /CHECK/);
});

test('data model: a second run of the migration changes nothing', () => {
  const db = productionLike();
  REBUILD.up(db);
  const once = [snapshot(db, 'guest_orders'), snapshot(db, 'guest_sessions')];
  REBUILD.up(db);
  assert.deepEqual([snapshot(db, 'guest_orders'), snapshot(db, 'guest_sessions')], once);
});

test('data model: an EMPTY table keeps its raised id counter, so no new id collides with an `order:<id>` ref kept by v5', () => {
  const db = new Database(':memory:');
  BEFORE.forEach((m) => m.up(db));
  ['guest_orders', 'guest_sessions'].forEach((table) => {
    db.prepare(`UPDATE sqlite_sequence SET seq = 41 WHERE name = '${table}'`).run();
    if (!db.prepare('SELECT 1 FROM sqlite_sequence WHERE name = ?').get(table)) db.prepare('INSERT INTO sqlite_sequence(name, seq) VALUES (?, 41)').run(table);
  });
  REBUILD.up(db);
  ['guest_orders', 'guest_sessions'].forEach((table) => assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sqlite_sequence WHERE name = ?').get(table).n, 1, `${table} has one counter row`));
  const { lastInsertRowid } = db.prepare("INSERT INTO guest_orders (resourceBookingId, payment, status, linesJson, createdAt) VALUES (5, 'note', 'confirmed', '[]', 'now')").run();
  assert.equal(Number(lastInsertRowid), 42);
  const session = db.prepare("INSERT INTO guest_sessions (tokenHash, propertyId, resourceBookingId, mode, origin, createdAt, lastSeenAt, expiresAt) VALUES ('t', NULL, 9, 'session', 'link', 'n', 'n', 'n')").run();
  assert.equal(Number(session.lastInsertRowid), 42);
});
