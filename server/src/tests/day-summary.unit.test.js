// specs/planning/dashboard-day-strip-and-key-figures.md rules 6-7 — the home's « Aujourd'hui » strip.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { daySummary } = require('../domains/calendar/utils/daySummary');
const { testDb, settings, property, client } = require('./testDb');
const planningDaysModel = require('../domains/calendar/models/planningDaysModel');

const stay = (kind, done = false) => ({ kind, done, reservation: { id: 1 } });
const byKey = (list) => Object.fromEntries(list.map((c) => [c.key, c]));

test('four counts, in order, with their captions', () => {
  const list = daySummary({
    events: [stay('arrival', true), stay('arrival'), stay('arrival'), stay('departure', true)],
    inHouse: { stays: 3, guests: 7 },
    properties: 4,
  });
  assert.deepEqual(list.map((c) => c.key), ['arrivals', 'departures', 'inHouse', 'guests']);
  assert.deepEqual(list.map((c) => c.count), [3, 1, 3, 7]);
  const c = byKey(list);
  assert.equal(c.arrivals.caption, '1 faite · 2 à venir');
  assert.equal(c.departures.caption, 'tous faits');
  assert.equal(c.inHouse.caption, 'sur 4 logements');
  assert.equal(c.guests.caption, 'personnes ce soir');
});

test('plurals: faites / faits and the singular forms', () => {
  const c = byKey(daySummary({ events: [stay('arrival', true), stay('arrival', true), stay('arrival'), stay('departure'), stay('departure')], inHouse: { stays: 1, guests: 1 }, properties: 1 }));
  assert.equal(c.arrivals.caption, '2 faites · 1 à venir');
  assert.equal(c.departures.caption, '0 fait · 2 à venir');
  assert.equal(c.inHouse.caption, 'sur 1 logement');
  assert.equal(c.guests.caption, 'personne ce soir');
});

test('nothing today: « aucune » / « aucun », in-house still drawn', () => {
  const c = byKey(daySummary({ events: [], inHouse: { stays: 2, guests: 5 }, properties: 3 }));
  assert.equal(c.arrivals.count, 0);
  assert.equal(c.arrivals.caption, 'aucune');
  assert.equal(c.departures.caption, 'aucun');
  assert.equal(c.inHouse.count, 2);
});

test('a plugin event is never counted', () => {
  const c = byKey(daySummary({ events: [{ kind: 'arrival', pluginId: 'bath', done: false }, stay('arrival')], inHouse: { stays: 0, guests: 0 }, properties: 1 }));
  assert.equal(c.arrivals.count, 1);
});

test('tonight: a stay leaving today is out, one arriving today is in, a cancelled one is ignored; the party is adults + children + teens + babies', () => {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Gite' });
  property(db, { id: 2, name: 'Yourte' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  const add = (id, startDate, endDate, adults, children, babies, kind = 'reservation') => db.prepare(
    'INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, adults, children, babies) VALUES (?, ?, 1, 1, ?, ?, ?, ?, ?)',
  ).run(id, kind, startDate, endDate, adults, children, babies);
  add(1, '2030-06-01', '2030-06-05', 2, 1, 1); // date-literal-ok: compared with the day passed to inHouseOn, never with today
  add(2, '2030-06-03', '2030-06-04', 2, 0, 0); // date-literal-ok: compared with the day passed to inHouseOn, never with today
  add(3, '2030-06-05', '2030-06-08', 3, 0, 0); // date-literal-ok: compared with the day passed to inHouseOn, never with today
  add(4, '2030-06-01', '2030-06-09', 9, 0, 0, 'cancelled'); // date-literal-ok: compared with the day passed to inHouseOn, never with today
  db.prepare('UPDATE reservations SET teens = 2 WHERE id = 3').run();
  const model = planningDaysModel.create(db);
  assert.deepEqual({ ...model.inHouseOn('2030-06-03') }, { stays: 2, guests: 6 }); // date-literal-ok: compared with the day passed to inHouseOn, never with today
  assert.deepEqual({ ...model.inHouseOn('2030-06-05') }, { stays: 1, guests: 5 }); // date-literal-ok: compared with the day passed to inHouseOn, never with today
  assert.equal(model.propertyCount(), 2);
});
