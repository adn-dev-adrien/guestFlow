// specs/planning/dashboard-ical-new-reservations.md (amendment 2026-12-01) — rules 11 and 13: the sessions the plugin declares to the
// dashboard's « Nouvelles réservations » card (SDK 2.52.0 `ctx.newBookings`).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { testDb, client, reservation, insertRow } = require('../../../tests/testDb');
const { createNewBookings } = require('../newBookings');

const since = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

function fresh() {
  const db = testDb({ plugins: ['hourly-resources'] });
  insertRow(db, 'resources', { id: 1, name: 'Bain nordique' });
  client(db, { id: 1, firstName: 'Claire', lastName: 'Martin' });
  return db;
}

function add(db, { age = '+0 seconds', reservationId = null, clientId = 1, people = 2 } = {}) {
  if (reservationId != null && !db.prepare('SELECT 1 FROM reservations WHERE id = ?').get(reservationId)) reservation(db, { id: reservationId });
  // The real table keeps a resource's slot unique: the first row is 18:00-20:00, the next ones sit earlier in the day.
  const n = db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n;
  const [startTime, endTime] = n === 0 ? ['18:00', '20:00'] : [`${String(8 + n).padStart(2, '0')}:00`, `${String(8 + n).padStart(2, '0')}:30`];
  return Number(db.prepare(`INSERT INTO resource_bookings (resourceId, reservationId, clientId, date, startTime, endTime, people, createdAt)
    VALUES (1, ?, ?, ?, ?, ?, ?, datetime('now', ?))`).run(reservationId, clientId, day, startTime, endTime, people, age).lastInsertRowid);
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
  [['booked', site], ['held', held]].forEach(([state, bookingId]) => insertRow(db, 'resource_session_orders', {
    ref: `order-${bookingId}`, state, bookingId, resourceId: 1, date: day, startTime: '18:00', endTime: '20:00', minutes: 120, people: 2, firstName: 'Claire', lastName: 'Martin', email: 'c@example.test', phone: '', dueCents: 0, heldUntil: '', createdAt: '', // the order's own fields: only state and bookingId matter here
  }));
  const labels = Object.fromEntries(createNewBookings(db).list({ since: since() }).map((r) => [r.key, r.platformLabel]));
  assert.deepEqual(labels, { [`hourly-resources:${site}`]: 'Site', [`hourly-resources:${held}`]: 'Direct', [`hourly-resources:${entered}`]: 'Direct' });
});

test('rule 13 — a session booked with a voucher reads its origin from the channel its terms were accepted on', () => {
  const db = fresh();
  const site = add(db, { age: '-1 hours' });
  const monBain = add(db, { age: '-2 hours' });
  const appli = add(db, { age: '-3 hours' });
  // An acceptance names the terms version it accepted (foreign key).
  const termsVersionId = insertRow(db, 'terms_versions', { version: 1, markdownFr: '', markdownEn: '', htmlFr: '', htmlEn: '', variablesJson: '{}', contentHash: 'h1', publishedAt: '2026-01-01T00:00:00Z' }); // date-literal-ok: a label, never compared with today
  const insert = { run: (subjectType, subjectRef, channel) => insertRow(db, 'terms_acceptances', { subjectType, subjectRef, channel, termsVersionId, acceptedAt: '2026-01-01T00:00:00Z' }) }; // date-literal-ok: a label, never compared with today
  insert.run('outsideBooking', site, 'site');
  insert.run('outsideBooking', monBain, 'mon-bain');
  insert.run('outsideBooking', appli, 'guest-app');
  insert.run('reservation', appli, 'site');
  const labels = Object.fromEntries(createNewBookings(db).list({ since: since() }).map((r) => [r.key, r.platformLabel]));
  assert.deepEqual(labels, { [`hourly-resources:${site}`]: 'Site', [`hourly-resources:${monBain}`]: 'Mon bain', [`hourly-resources:${appli}`]: 'Direct' });
});

test('rule 13 — the client name is the record\'s, a row stored with none reads #id; people may be null', () => {
  const db = fresh();
  const named = add(db, { people: null, age: '-1 hours' });
  const anonymous = add(db, { clientId: null, age: '-2 hours' });
  const rows = createNewBookings(db).list({ since: since() });
  assert.equal(rows[0].clientName, 'Claire Martin');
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
