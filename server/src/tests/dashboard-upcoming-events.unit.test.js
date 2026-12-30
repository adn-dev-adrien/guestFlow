// specs/planning/dashboard-upcoming-events.md rules 1-7 — the home's « Événements à venir »: one chronological list of the stays' day events and
// of what the live plugins bring (`ctx.dayEvents`), ordered by the server; a failing or off plugin contributes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const coreServices = require('../plugins/sdk/coreServices');
const { createContext } = require('../plugins/sdk/createContext');
const { arrangeDayEvents } = require('../domains/reservations/utils/dayEvents');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { farDay } = require('./farYearFixture');

const TODAY = farDay();
const TOMORROW = farDay(1);
const IN_THREE_DAYS = farDay(3);

const event = (key, kind, time, extra = {}) => ({ key, kind, time, date: TODAY, done: false, place: 'Gîte', ...extra });
const keys = (events) => events.map((e) => e.key);

test('rule 4 — events are ordered by date, then hour', () => {
  const ordered = arrangeDayEvents([
    event('later', 'arrival', '15:00', { date: TOMORROW }),
    event('afternoon', 'arrival', '15:00'),
    event('morning', 'departure', '10:00'),
    event('bath', 'arrival', '12:30'),
  ], TODAY);
  assert.deepEqual(keys(ordered), ['morning', 'bath', 'afternoon', 'later']);
});

test('rule 4 — equal hours: departures, then arrivals, then sessions; then place name; then key', () => {
  const ordered = arrangeDayEvents([
    event('session', 'session', '16:00'),
    event('arrival-b', 'arrival', '16:00', { place: 'Bain' }),
    event('arrival-a2', 'arrival', '16:00', { place: 'Alcôve' }),
    event('arrival-a1', 'arrival', '16:00', { place: 'Alcôve' }),
    event('departure', 'departure', '16:00', { place: 'Zéro' }),
  ], TODAY);
  assert.deepEqual(keys(ordered), ['departure', 'arrival-a1', 'arrival-a2', 'arrival-b', 'session']);
});

test('rule 4 — an event with no hour comes after the timed ones of its day', () => {
  const ordered = arrangeDayEvents([event('none', 'arrival', ''), event('late', 'arrival', '23:00')], TODAY);
  assert.deepEqual(keys(ordered), ['late', 'none']);
});

test('rule 5 — done events sink after the pending ones of their own day, still above the next day', () => {
  const ordered = arrangeDayEvents([
    event('done-early', 'departure', '08:00', { done: true }),
    event('pending-late', 'arrival', '18:00'),
    event('pending-early', 'departure', '10:00'),
    event('tomorrow-pending', 'arrival', '09:00', { date: TOMORROW }),
    event('tomorrow-done', 'arrival', '08:00', { date: TOMORROW, done: true }),
    event('done-late', 'arrival', '17:00', { done: true }),
  ], TODAY);
  assert.deepEqual(keys(ordered), ['pending-early', 'pending-late', 'done-early', 'done-late', 'tomorrow-pending', 'tomorrow-done']);
});

test('rule 4 — a heading label rides every event once one is not today, none for a list of today alone', () => {
  const single = arrangeDayEvents([event('a', 'arrival', '15:00'), event('b', 'departure', '10:00')], TODAY);
  assert.ok(single.every((e) => !('dayLabel' in e)));
  const laterOnly = arrangeDayEvents([event('a', 'arrival', '17:00', { date: IN_THREE_DAYS }), event('b', 'departure', '18:30', { date: IN_THREE_DAYS })], TODAY);
  assert.ok(laterOnly.every((e) => e.dayLabel && !/Aujourd'hui/.test(e.dayLabel)), 'a list of one later day still says which day');
  const several = arrangeDayEvents([event('a', 'arrival', '15:00'), event('b', 'arrival', '15:00', { date: TOMORROW }), event('c', 'arrival', '15:00', { date: IN_THREE_DAYS })], TODAY);
  assert.match(several[0].dayLabel, /^Aujourd'hui — \p{L}+ \d+ \p{L}+/u);
  assert.match(several[1].dayLabel, /^Demain — \p{L}+ \d+ \p{L}+/u);
  assert.doesNotMatch(several[2].dayLabel, /—/);
});

test('rule 4 — the input is left untouched', () => {
  const input = [event('b', 'arrival', '16:00'), event('a', 'arrival', '09:00')];
  arrangeDayEvents(input, TODAY);
  assert.deepEqual(keys(input), ['b', 'a']);
});

// The plugin collector — rule 6.
function plugin(id, dayEvents) {
  const ctx = createContext(id, { db: null });
  ctx.dayEvents(dayEvents);
}
const live = (ids) => registry.configure({ isActive: (id) => ids.includes(id), allows: () => true });

test('specs/plugins/plugins-phase-1-sdk.md rule 70 (dashboard-upcoming-events rule 6) — every live plugin\'s events are collected, tagged with its id, entries that are not events dropped', () => {
  registry.reset();
  live(['a']);
  plugin('a', ({ from, to }) => [
    { key: 'k1', kind: 'arrival', date: from, time: '12:00', item: { to } },
    { key: 'k2', kind: 'unknown', date: from },
    { kind: 'arrival', date: from },
    { key: 'k3', kind: 'arrival', date: 'not-a-date' },
    null,
  ]);
  const got = coreServices.dayEvents({ from: TODAY, to: IN_THREE_DAYS });
  assert.deepEqual(got.map((e) => [e.key, e.pluginId]), [['k1', 'a']]);
  assert.equal(got[0].item.to, IN_THREE_DAYS);
});

test('rule 6 — a failing source contributes nothing and the others still answer', () => {
  registry.reset();
  live(['bad', 'good']);
  plugin('bad', () => { throw new Error('boom'); });
  plugin('good', ({ from }) => [{ key: 'ok', kind: 'session', date: from, time: '10:00' }]);
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    assert.deepEqual(coreServices.dayEvents({ from: TODAY, to: TODAY }).map((e) => e.key), ['ok']);
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1);
});

test('rule 6 — a plugin that is off brings no event, and a source answering a non-list is ignored', () => {
  registry.reset();
  live([]);
  plugin('off', ({ from }) => [{ key: 'x', kind: 'arrival', date: from }]);
  assert.deepEqual(coreServices.dayEvents({ from: TODAY, to: TODAY }), []);
  live(['odd']);
  plugin('odd', () => 'nope');
  assert.deepEqual(coreServices.dayEvents({ from: TODAY, to: TODAY }), []);
});

test('rule 6 — a plugin declares one day-events source only', () => {
  registry.reset();
  const ctx = createContext('twice', { db: null });
  ctx.dayEvents(() => []);
  assert.throws(() => ctx.dayEvents(() => []), /already declared/);
  assert.throws(() => createContext('notfn', { db: null }).dayEvents('x'), /needs a function/);
});

// The controller — rules 1-3, 7.
function controllerWith({ departures = [], arrivals = [], plugins, reception = false } = {}) {
  const calls = [];
  const rows = (list) => list.map(({ id }) => ({ id, date: TODAY }));
  const model = {
    arrivalsInRange: () => rows(arrivals),
    departuresInRange: () => rows(departures),
    nextArrivalDayAfter: () => null,
    inHouseOn: () => ({ stays: 0, guests: 0 }),
    inHouseStaysOn: () => [],
    inProgressOn: () => [],
    propertyCount: () => 0,
  };
  const all = [...departures, ...arrivals];
  const controller = buildController({
    planningDaysModel: model,
    detailOf: (id) => all.find((r) => r.id === id),
    today: () => TODAY,
    dayEventsOfPlugins: (window) => { calls.push(window); return plugins ? plugins(window) : []; },
    composed: { displayOf: () => new Map(), nameOf: () => '' },
  });
  let body = null;
  controller.today({ user: { roles: [reception ? 'reception' : 'admin'] }, query: {} }, { json: (b) => { body = b; return b; } });
  return { body, calls };
}

test('rules 1-2 — the stays of today and the plugins\' events are one list in the response, arrivals / departures gone', () => {
  const { body } = controllerWith({
    departures: [{ id: 1, propertyName: 'Gîte', checkOutTime: '11:00', checkInDone: true }],
    arrivals: [{ id: 2, propertyName: 'Gîte', checkInTime: '15:00' }],
    plugins: () => [
      { key: 'bath-arrival', kind: 'arrival', date: TODAY, time: '13:00', pluginId: 'hourly-resources', place: 'Bain', done: false },
      { key: 'bath-next-day', kind: 'arrival', date: TOMORROW, time: '09:00', pluginId: 'hourly-resources', place: 'Bain', done: false },
    ],
  });
  assert.deepEqual(keys(body.events), ['departure-1', 'bath-arrival', 'arrival-2', 'bath-next-day']);
  assert.equal(body.arrivals, undefined);
  assert.equal(body.departures, undefined);
  assert.equal(body.today, TODAY);
  assert.ok(body.events.every((e) => e.dayLabel), 'the list spans two days: every event has its heading');
  assert.equal(body.events[0].reservation.id, 1);
});

test('rule 2 — stays are today\'s only: the stay events all carry today\'s date', () => {
  const { body } = controllerWith({ departures: [{ id: 1, propertyName: 'A', checkInDone: true }], arrivals: [{ id: 2, propertyName: 'B' }] });
  assert.deepEqual(body.events.map((e) => e.date), [TODAY, TODAY]);
});

test('rule 5 — a stay ticked « Parti » or « Arrivé » goes after its day\'s pending events', () => {
  const { body } = controllerWith({
    departures: [{ id: 1, propertyName: 'A', checkOutTime: '08:00', checkOutDone: true, checkInDone: true }],
    arrivals: [{ id: 2, propertyName: 'B', checkInTime: '16:00', checkInDone: true }, { id: 3, propertyName: 'C', checkInTime: '20:00' }],
  });
  assert.deepEqual(keys(body.events), ['arrival-3', 'departure-1', 'arrival-2']);
  assert.deepEqual(body.events.map((e) => e.done), [false, true, true]);
});

test('rule 3 — the plugins are asked for today and the 6 following days, with the reception flag', () => {
  const admin = controllerWith();
  assert.deepEqual(admin.calls, [{ from: TODAY, to: farDay(6), reception: false }]);
  const reception = controllerWith({ reception: true });
  assert.equal(reception.calls[0].reception, true);
});
