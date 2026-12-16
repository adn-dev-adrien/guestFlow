// specs/resources/resource-ignition-task.md rule 8 — the bookings made outside a stay (site, « Mon bain », operator) carry the
// « Démarrer » task the evening before like a stay session, tickable on `resource_bookings.ignitionDoneAt`, and count as siblings
// for the « still hot » check both ways (RL3-3).

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { buildModel } = require('../planningCardsModel');
const { migrationsFor, hasColumn } = require('../migrations');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const HOT_TUB = 2;
// date-literal-ok: ignition arithmetic is pure wall-clock, nothing compares these days with today
const DAY = '2026-11-15'; // date-literal-ok: pure wall-clock arithmetic
const EVE = '2026-11-14'; // date-literal-ok: the evening before DAY
const RANGE = { from: '2026-11-01', to: '2026-11-30' }; // date-literal-ok: a window around DAY

function makeDb({ withBookings = true, heatUpMinutes = 360, heatRetentionMinutes = 90 } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, showsPlanningCard INTEGER DEFAULT 0,
      heatUpMinutes INTEGER NOT NULL DEFAULT 0, heatRetentionMinutes INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER, sessions TEXT);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT DEFAULT 'reservation', clientId INTEGER, propertyId INTEGER, icalOriginalSummary TEXT);
    CREATE TABLE clients (id INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    INSERT INTO clients (id, firstName, lastName) VALUES (2, 'Alice', 'Martin');
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT);
  `);
  if (withBookings) {
    db.exec(`CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY AUTOINCREMENT, resourceId INTEGER NOT NULL, reservationId INTEGER,
      clientId INTEGER, propertyId INTEGER, date TEXT NOT NULL, startTime TEXT NOT NULL, endTime TEXT NOT NULL, noShowAt TEXT)`);
    migrationsFor(() => null).find((m) => m.name === 'resource_bookings_ignition_done_v15').up(db);
  }
  db.prepare('INSERT INTO resources (id, name, showsPlanningCard, heatUpMinutes, heatRetentionMinutes) VALUES (?, ?, 1, ?, ?)')
    .run(HOT_TUB, 'Bain nordique', heatUpMinutes, heatRetentionMinutes);
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jean', 'Dupont')").run();
  db.prepare("INSERT INTO reservations (id, clientId) VALUES (1, 1)").run();
  return db;
}
const addBooking = (db, date, startTime, endTime, extra = {}) => db.prepare(
  'INSERT INTO resource_bookings (resourceId, date, startTime, endTime, clientId, noShowAt) VALUES (?, ?, ?, ?, 2, ?)',
).run(HOT_TUB, date, startTime, endTime, extra.noShowAt ?? null).lastInsertRowid;
const addStay = (db, sessions) => db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (1, ?, ?)')
  .run(HOT_TUB, JSON.stringify(sessions));
const ignitionsOn = (cards, date) => (cards[date]?.items || []).filter((i) => i.kind === 'ignition');

test('the migration adds a nullable ignitionDoneAt, twice without harm', () => {
  const db = makeDb();
  const up = migrationsFor(() => null).find((m) => m.name === 'resource_bookings_ignition_done_v15').up;
  up(db);
  assert.ok(hasColumn(db, 'resource_bookings', 'ignitionDoneAt'));
  const id = addBooking(db, DAY, '13:00', '15:00');
  assert.equal(db.prepare('SELECT ignitionDoneAt AS v FROM resource_bookings WHERE id = ?').get(id).v, null);
});

test('an outside booking at 13:00 with 6 h of heat-up is lit at 07:00 the day before', () => {
  const db = makeDb();
  const id = addBooking(db, DAY, '13:00', '15:00');
  const [card] = ignitionsOn(buildModel(db).cardsInRange(RANGE), EVE);
  assert.ok(card, 'the « démarrer » card lands on the evening before');
  assert.equal(card.bookingId, id);
  assert.equal(card.reservationId, null);
  assert.equal(card.ignitionAt, '07:00');
  assert.equal(card.sessionStart, '13:00');
  assert.equal(card.clientName, 'Alice Martin');
  assert.equal(card.done, false);
});

test('a booking linked to a stay carries that stay as reservationId next to its bookingId', () => {
  const db = makeDb();
  const id = addBooking(db, DAY, '13:00', '15:00');
  db.prepare('UPDATE resource_bookings SET reservationId = 1 WHERE id = ?').run(id);
  const [card] = ignitionsOn(buildModel(db).cardsInRange(RANGE), EVE);
  assert.equal(card.bookingId, id);
  assert.equal(card.reservationId, 1);
  assert.equal(card.lineId, null);
});

test('a booking lit the same morning gets no card', () => {
  const db = makeDb({ heatUpMinutes: 180 });
  addBooking(db, DAY, '13:00', '15:00');
  assert.equal(ignitionsOn(buildModel(db).cardsInRange(RANGE), EVE).length, 0);
});

test('a booking within the retention of a stay session gets none, and the stay session after a booking gets none', () => {
  const db = makeDb();
  addStay(db, [{ date: DAY, start: '11:00', end: '12:00' }]);
  addBooking(db, DAY, '13:00', '14:00');
  let cards = buildModel(db).cardsInRange(RANGE);
  assert.equal(ignitionsOn(cards, EVE).length, 1, 'only the 11:00 stay session needs lighting');
  assert.equal(ignitionsOn(cards, EVE)[0].bookingId, undefined);

  const db2 = makeDb();
  addBooking(db2, DAY, '11:00', '12:00');
  addStay(db2, [{ date: DAY, start: '13:00', end: '14:00' }]);
  cards = buildModel(db2).cardsInRange(RANGE);
  const cardsOfTheEve = ignitionsOn(cards, EVE);
  assert.equal(cardsOfTheEve.length, 1);
  assert.ok(cardsOfTheEve[0].bookingId, 'the booking is lit, the stay session after it is still hot');
});

test('a no-show booking is not lit', () => {
  const db = makeDb();
  addBooking(db, DAY, '13:00', '15:00', { noShowAt: `${DAY}T14:00:00Z` });
  assert.equal(ignitionsOn(buildModel(db).cardsInRange(RANGE), EVE).length, 0);
});

test('ticking the booking ignition sets ignitionDoneAt, and the card reads it back; untick clears it', () => {
  const db = makeDb();
  const id = addBooking(db, DAY, '13:00', '15:00');
  const model = buildModel(db);
  assert.deepEqual(model.setBookingIgnitionDone({ bookingId: id, done: true }), { ok: true, done: true });
  assert.ok(db.prepare('SELECT ignitionDoneAt AS v FROM resource_bookings WHERE id = ?').get(id).v);
  assert.equal(ignitionsOn(model.cardsInRange(RANGE), EVE)[0].done, true);
  model.setBookingIgnitionDone({ bookingId: id, done: false });
  assert.equal(ignitionsOn(model.cardsInRange(RANGE), EVE)[0].done, false);
  assert.deepEqual(model.setBookingIgnitionDone({ bookingId: 999, done: true }), { error: 'NOT_FOUND' });
});

test('a database without resource_bookings (or without the column) yields stay cards only', () => {
  const db = makeDb({ withBookings: false });
  addStay(db, [{ date: DAY, start: '13:00', end: '14:00' }]);
  const model = buildModel(db);
  assert.equal(ignitionsOn(model.cardsInRange(RANGE), EVE).length, 1);
  assert.deepEqual(model.setBookingIgnitionDone({ bookingId: 1, done: true }), { error: 'NO_COLUMN' });
});
