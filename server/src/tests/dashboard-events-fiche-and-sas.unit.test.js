// specs/planning/dashboard-events-fiche-and-sas.md rules 1 and 5 — the home's events: a stay's departure waits for its arrival (« Arrivé »
// ticked), each arrival / departure carries the state of its SAS button, and a plugin's own `sas` passes the collector or is dropped.
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const coreServices = require('../plugins/sdk/coreServices');
const { createContext } = require('../plugins/sdk/createContext');
const { departureWaitsForArrival, staySasOf, validSas } = require('../domains/reservations/utils/dayEvents');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { farDay } = require('./farYearFixture');

const TODAY = farDay();

test('rule 1 — a stay departure waits for « Arrivé »: hidden without it, shown with it', () => {
  assert.equal(departureWaitsForArrival({ id: 1 }), true);
  assert.equal(departureWaitsForArrival({ id: 1, checkInDone: 0 }), true);
  assert.equal(departureWaitsForArrival({ id: 1, checkInDone: 1 }), false);
  assert.equal(departureWaitsForArrival({ id: 1, checkInDone: true }), false);
});

test('rule 5 — a stay\'s sas: side, done from the SAS timestamp, the reception lock, null for an administrator', () => {
  const stay = {
    arrivalSasDoneAt: '2026-12-09T10:00:00Z', departureSasDoneAt: null, arrivalSasLock: 'done', departureSasLock: 'future', // date-literal-ok: SAS timestamp, never compared with today
  };
  assert.deepEqual(staySasOf(stay, 'arrival', { sasLive: true }), { side: 'arrival', done: true, lock: 'done' });
  assert.deepEqual(staySasOf(stay, 'departure', { sasLive: true }), { side: 'departure', done: false, lock: 'future' });
  assert.deepEqual(staySasOf({ arrivalSasDoneAt: null }, 'arrival', { sasLive: true }), { side: 'arrival', done: false, lock: null });
});

test('rule 5 — no sas when the SAS plugin is off or the side is unknown', () => {
  assert.equal(staySasOf({}, 'arrival', { sasLive: false }), null);
  assert.equal(staySasOf({}, 'session', { sasLive: true }), null);
});

function controllerWith({ departures = [], arrivals = [], sasLive = true, reception = false } = {}) {
  const rows = (list) => list.map(({ id }) => ({ id, date: TODAY }));
  const all = [...departures, ...arrivals];
  const controller = buildController({
    planningDaysModel: { arrivalsInRange: () => rows(arrivals), departuresInRange: () => rows(departures), nextArrivalDayAfter: () => null, inHouseOn: () => ({ stays: 0, guests: 0 }), inHouseStaysOn: () => [], inProgressOn: () => [], propertyCount: () => 0 },
    detailOf: (id) => all.find((r) => r.id === id),
    today: () => TODAY,
    dayEventsOfPlugins: () => [],
    isSasLive: () => sasLive,
    composed: { displayOf: () => new Map(), nameOf: () => '' },
  });
  let body = null;
  controller.today({ user: { roles: [reception ? 'reception' : 'admin'] }, query: {} }, { json: (b) => { body = b; return b; } });
  return body;
}

test('rule 1 — the controller leaves out a departure whose arrival was never recorded, however it was recorded otherwise', () => {
  const body = controllerWith({
    departures: [
      { id: 1, propertyName: 'A', checkInDone: 1, arrivalSasDoneAt: null },
      { id: 2, propertyName: 'B', checkInDone: 0, arrivalSasDoneAt: null },
      { id: 3, propertyName: 'C', checkInDone: 1, arrivalSasDoneAt: '2026-01-01T10:00:00Z' }, // date-literal-ok: SAS timestamp, never compared with today
    ],
    arrivals: [{ id: 4, propertyName: 'D', checkInDone: 0 }],
  });
  assert.deepEqual(body.events.filter((e) => e.kind === 'departure').map((e) => e.reservation.id).sort(), [1, 3]);
  assert.equal(body.events.filter((e) => e.kind === 'arrival').length, 1, 'arrivals are never held back');
});

test('rule 5 — each stay event carries its sas; a departure reads the departure SAS', () => {
  const body = controllerWith({
    departures: [{ id: 1, propertyName: 'A', checkInDone: 1, departureSasDoneAt: '2026-12-09T09:00:00Z' }], // date-literal-ok: SAS timestamp, never compared with today
    arrivals: [{ id: 2, propertyName: 'B' }],
  });
  const byKind = Object.fromEntries(body.events.map((e) => [e.kind, e.sas]));
  assert.deepEqual(byKind.departure, { side: 'departure', done: true, lock: null });
  assert.deepEqual(byKind.arrival, { side: 'arrival', done: false, lock: null });
});

test('rule 5 — the reception lock rides the sas; without the SAS plugin there is no sas at all', () => {
  const reception = controllerWith({ reception: true, arrivals: [{ id: 2, propertyName: 'B', startDate: '2999-01-01', endDate: '2999-01-03' }] });
  assert.equal(reception.events[0].reservation.arrivalSasLock, 'future');
  assert.deepEqual(reception.events[0].sas, { side: 'arrival', done: false, lock: 'future' });
  const off = controllerWith({ sasLive: false, arrivals: [{ id: 2, propertyName: 'B' }] });
  assert.equal('sas' in off.events[0], false);
});

test('rule 5 — validSas keeps the exact shape and drops anything else', () => {
  assert.deepEqual(validSas({ side: 'arrival', done: false, lock: null }), { side: 'arrival', done: false, lock: null });
  assert.deepEqual(validSas({ side: 'departure', done: true, lock: 'past', extra: 1 }), { side: 'departure', done: true, lock: 'past' });
  assert.deepEqual(validSas({ side: 'departure', done: true }), { side: 'departure', done: true, lock: null });
  [null, 'x', { side: 'session', done: true, lock: null }, { side: 'arrival', done: 'yes', lock: null }, { side: 'arrival', done: true, lock: 4 }]
    .forEach((bad) => assert.equal(validSas(bad), undefined));
});

test('rule 5 (SDK 2.68.0) — a plugin\'s sas passes the collector, an invalid one is dropped and the event stays', () => {
  registry.reset();
  registry.configure({ isActive: (id) => id === 'p', allows: () => true });
  createContext('p', { db: null }).dayEvents(({ from }) => [
    { key: 'good', kind: 'arrival', date: from, time: '10:00', sas: { side: 'arrival', done: true, lock: 'done' } },
    { key: 'bad', kind: 'arrival', date: from, time: '11:00', sas: { side: 'nope', done: 1 } },
    { key: 'none', kind: 'session', date: from, time: '12:00' },
  ]);
  const got = coreServices.dayEvents({ from: TODAY, to: TODAY });
  const by = Object.fromEntries(got.map((e) => [e.key, e]));
  assert.deepEqual(by.good.sas, { side: 'arrival', done: true, lock: 'done' });
  assert.equal('sas' in by.bad, false);
  assert.equal('sas' in by.none, false);
  assert.equal(got.length, 3);
});
