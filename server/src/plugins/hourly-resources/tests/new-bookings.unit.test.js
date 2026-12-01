// specs/planning/dashboard-ical-new-reservations.md (amendment 2026-12-01) — rules 11 and 13: the sessions the plugin declares to the
// dashboard's « Nouvelles réservations » card (SDK 2.52.0 `ctx.newBookings`).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { createNewBookings } = require('../newBookings');

const DDL = `
  CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT);
  CREATE TABLE resources (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT);
  CREATE TABLE resource_bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, resourceId INTEGER NOT NULL, reservationId INTEGER, clientId INTEGER, clientName TEXT,
    date TEXT NOT NULL, startTime TEXT NOT NULL, endTime TEXT NOT NULL, people INTEGER, createdAt TEXT
  );
  CREATE TABLE resource_session_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, state TEXT NOT NULL, bookingId INTEGER);
  CREATE TABLE terms_acceptances (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subjectType TEXT NOT NULL DEFAULT 'reservation', subjectRef TEXT, channel TEXT NOT NULL DEFAULT 'site'
  );
`;
const since = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

function fresh() {
  const db = new Database(':memory:');
  db.exec(DDL);
  db.prepare("INSERT INTO resources (id, name) VALUES (1, 'Bain nordique')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Claire', 'Martin')").run();
  return db;
}

function add(db, { age = '+0 seconds', reservationId = null, clientId = 1, clientName = null, people = 2 } = {}) {
  return Number(db.prepare(`INSERT INTO resource_bookings (resourceId, reservationId, clientId, clientName, date, startTime, endTime, people, createdAt)
    VALUES (1, ?, ?, ?, ?, '18:00', '20:00', ?, datetime('now', ?))`).run(reservationId, clientId, clientName, day, people, age).lastInsertRowid);
}

test('rule 11 — lists an outside-stay session of the window, shaped for the card', () => {
  const db = fresh();
  const id = add(db);
  const [row] = createNewBookings(db).list({ since: since() });
  assert.deepEqual(row, {
    kind: 'session', key: `hourly-resources:${id}`, to: `/passages/${id}`, clientName: 'Claire Martin', propertyName: 'Bain nordique',
    date: day, startTime: '18:00', endTime: '20:00', people: 2, platformLabel: 'Direct', createdAt: row.createdAt,
  });
});

test('rule 11 — a session attached to a stay is not a new reservation', () => {
  const db = fresh();
  add(db, { reservationId: 7 });
  assert.deepEqual(createNewBookings(db).list({ since: since() }), []);
});

test('rule 11 — keeps a session created 23 h 59 ago, drops one created 24 h 01 ago', () => {
  const db = fresh();
  const inside = add(db, { age: '-1439 minutes' });
  add(db, { age: '-1441 minutes' });
  assert.deepEqual(createNewBookings(db).list({ since: since() }).map((r) => r.key), [`hourly-resources:${inside}`]);
});

test('rule 13 — « Site » when a booked website order produced it, « Direct » for a held or absent order', () => {
  const db = fresh();
  const site = add(db, { age: '-1 hours' });
  const held = add(db, { age: '-2 hours' });
  const entered = add(db, { age: '-3 hours' });
  db.prepare("INSERT INTO resource_session_orders (state, bookingId) VALUES ('booked', ?), ('held', ?)").run(site, held);
  const labels = Object.fromEntries(createNewBookings(db).list({ since: since() }).map((r) => [r.key, r.platformLabel]));
  assert.deepEqual(labels, { [`hourly-resources:${site}`]: 'Site', [`hourly-resources:${held}`]: 'Direct', [`hourly-resources:${entered}`]: 'Direct' });
});

test('rule 13 — a session booked with a voucher reads its origin from the channel its terms were accepted on', () => {
  const db = fresh();
  const site = add(db, { age: '-1 hours' });
  const monBain = add(db, { age: '-2 hours' });
  const appli = add(db, { age: '-3 hours' });
  const insert = db.prepare("INSERT INTO terms_acceptances (subjectType, subjectRef, channel) VALUES (?, ?, ?)");
  insert.run('outsideBooking', site, 'site');
  insert.run('outsideBooking', monBain, 'mon-bain');
  insert.run('outsideBooking', appli, 'guest-app');
  insert.run('reservation', appli, 'site');
  const labels = Object.fromEntries(createNewBookings(db).list({ since: since() }).map((r) => [r.key, r.platformLabel]));
  assert.deepEqual(labels, { [`hourly-resources:${site}`]: 'Site', [`hourly-resources:${monBain}`]: 'Mon bain', [`hourly-resources:${appli}`]: 'Direct' });
});

test('rule 13 — the client name falls back to the stored name, then to #id; people may be null', () => {
  const db = fresh();
  const named = add(db, { clientId: null, clientName: 'Paul Durand', people: null, age: '-1 hours' });
  const anonymous = add(db, { clientId: null, age: '-2 hours' });
  const rows = createNewBookings(db).list({ since: since() });
  assert.equal(rows[0].clientName, 'Paul Durand');
  assert.equal(rows[0].people, null);
  assert.equal(rows[1].clientName, `#${anonymous}`);
  assert.equal(named < anonymous, true);
});

test('rule 13 — without the order and terms tables the origin is « Direct »; without the bookings table nothing is listed', () => {
  const db = fresh();
  add(db);
  db.exec('DROP TABLE resource_session_orders');
  db.exec('DROP TABLE terms_acceptances');
  assert.equal(createNewBookings(db).list({ since: since() })[0].platformLabel, 'Direct');
  assert.deepEqual(createNewBookings(new Database(':memory:')).list({ since: since() }), []);
});
