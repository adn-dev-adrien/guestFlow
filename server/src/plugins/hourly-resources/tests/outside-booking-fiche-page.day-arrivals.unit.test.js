// specs/plugins/plugins-phase-1-sdk.md rule 62, specs/resources/outside-booking-fiche-page.md rules 19-21 — the day's outside visits among « Arrivées du jour »: a generic core contribution point (`ctx.dayArrivals`) the plugin feeds,
// merged and ordered by time by the server with the stays' arrivals, the reception's projection without finance, nothing when the plugin is off.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./ficheFixture');
const registry = require('../../sdk/registry');
const planningDaysModel = require('../../../models/planningDaysModel');
const { buildController } = require('../../../controllers/planningController');
const dayArrivals = require('../../../utils/dayArrivals');
const { createDayArrivals } = require('../dayArrivals');

const { DAY, NEXT_DAY } = f;

function today(user = f.ADMIN) {
  const controller = buildController({
    planningDaysModel: planningDaysModel.create(f.db), detailOf: (id) => ({ id }), today: () => DAY,
  });
  let body = null;
  controller.today({ user, query: {} }, { json: (b) => { body = b; return b; } });
  return body;
}

const visitsOf = (arrivals) => arrivals.filter((item) => item.kind === 'visit');

test('rule 19 — the day\'s outside visits are in the planning-today arrivals as kind: visit items, ordered by time by the server', () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const late = f.book({ startTime: '16:00', endTime: '17:00', clientName: 'Zoé' });
  const early = f.book({ startTime: '10:00', endTime: '11:00', clientName: 'Adam', people: 2 });
  const elsewhere = f.book({ date: NEXT_DAY, clientName: 'Demain' });
  const { arrivals } = today();
  const visits = visitsOf(arrivals);
  assert.deepEqual(visits.map((item) => item.id), [early, late]);
  assert.ok(!visits.some((item) => item.id === elsewhere), 'another day is not listed');
  assert.deepEqual([visits[0].time, visits[0].displayName, visits[0].party, visits[0].resourceName], ['10:00', 'Adam', '2 pers. · Hors séjour', 'Bain fictif']);
  assert.equal(visits[0].cardKey, `visit-${early}`);
  assert.equal(visits[0].arrivalSasDone, false);
  assert.ok(visits[0].cardState, 'the administrator reads the payment state');
});

test('rule 19 — a visit marked absent, and a booking tied to a stay, are not listed; an arrived visit is, with its done state', async () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const absent = f.book({ clientName: 'Absent' });
  await f.call('noShow', { id: absent });
  const arrived = f.book({ clientName: 'Arrivé' });
  await f.call('commit', { id: arrived, body: {} });
  const ids = visitsOf(today().arrivals).map((item) => item.id);
  assert.ok(!ids.includes(absent));
  assert.ok(ids.includes(arrived));
  assert.equal(visitsOf(today().arrivals).find((item) => item.id === arrived).arrivalSasDone, true);
});

test('rule 19 — the contributions are merged by time among the stays: a visit goes before the first stay that arrives later, the stays keep their order', () => {
  const stays = [{ id: 1, checkInTime: '09:00' }, { id: 2, checkInTime: '15:00' }, { id: 3, checkInTime: '18:00' }];
  const merged = dayArrivals.merge(stays, [{ kind: 'visit', cardKey: 'visit-9', time: '16:30' }, { kind: 'visit', cardKey: 'visit-8', time: '08:00' }]);
  assert.deepEqual(merged.map((item) => item.id || item.cardKey), ['visit-8', 1, 2, 'visit-9', 3]);
  assert.deepEqual(dayArrivals.merge(stays, []).map((item) => item.id), [1, 2, 3], 'with no contribution the stays are untouched');
});

test('rule 19-21 — the reception\'s projection carries no payment state, the lock of its mini SAS, and the administrator\'s carries none', () => {
  f.setNow(`${DAY}T10:00:00Z`);
  const id = f.book({ startTime: '12:00', endTime: '13:00', clientName: 'Porte' });
  const reception = visitsOf(dayArrivals.list({ date: DAY, reception: true })).find((item) => item.id === id);
  assert.ok(!('cardState' in reception));
  assert.ok('arrivalSasLock' in reception);
  const admin = visitsOf(dayArrivals.list({ date: DAY, reception: false })).find((item) => item.id === id);
  assert.ok('cardState' in admin);
  assert.ok(!('arrivalSasLock' in admin));
  const clock = createDayArrivals({ bookings: () => f.bookings });
  const later = clock.list({ date: DAY, reception: true }, new Date(`${NEXT_DAY}T10:00:00Z`)).find((item) => item.id === id);
  assert.equal(later.arrivalSasLock, 'past', 'the lock is the stay SAS\'s window, judged on the clock it is given');
});

test('rule 21 — with the plugin off, « Arrivées du jour » is the stays\' own: no contribution, no error', () => {
  f.setNow(`${DAY}T10:00:00Z`);
  f.book({ clientName: 'Fantôme' });
  assert.ok(visitsOf(today().arrivals).length > 0);
  registry.configure({ isActive: () => false, allows: () => true });
  try {
    assert.deepEqual(visitsOf(today().arrivals), []);
    assert.deepEqual(dayArrivals.list({ date: DAY }), []);
  } finally {
    registry.configure({ isActive: () => true, allows: () => true });
  }
});

test('rule 21 — a throwing contribution is logged and skipped, the home never fails because of a plugin', () => {
  const real = registry.all().find((r) => r.id === 'hourly-resources');
  const kept = real.dayArrivals;
  const logged = [];
  real.dayArrivals = () => { throw new Error('boom'); };
  try {
    assert.deepEqual(dayArrivals.list({ date: DAY }, { error: (...args) => logged.push(args.join(' ')) }), []);
    assert.equal(logged.length, 1);
  } finally {
    real.dayArrivals = kept;
  }
});
