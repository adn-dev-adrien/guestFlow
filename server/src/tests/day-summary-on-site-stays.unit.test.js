// specs/planning/dashboard-on-site-list-and-phone-scroll.md rules 4 and 8 — the stays behind « Sur place ».
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { testDb, insertRow, property, client } = require('./testDb');
const planningDaysModel = require('../domains/calendar/models/planningDaysModel');
const { buildController } = require('../domains/calendar/controllers/planningController');

const TODAY = '2030-06-03'; // date-literal-ok: the controller is given its own day
const BEFORE = '2030-06-01'; // date-literal-ok: compared with TODAY, never with the clock
const AFTER = '2030-06-05'; // date-literal-ok: compared with TODAY, never with the clock

function fixture() {
  const db = testDb();
  property(db, { id: 1, name: 'Yourte' });
  property(db, { id: 2, name: 'Estiva' });
  property(db, { id: 3, name: 'Granja' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  client(db, { id: 2, firstName: '', lastName: '' });
  const stay = (id, propertyId, clientId, over = {}) => insertRow(db, 'reservations', {
    id, kind: 'reservation', propertyId, clientId, startDate: BEFORE, endDate: AFTER, adults: 2, ...over,
  });
  stay(1, 1, 1, { children: 1, teens: 1, babies: 1 });
  stay(2, 2, 2, { icalOriginalSummary: ' Airbnb - Marie ' });
  stay(3, 3, 2, { adults: 0 });
  stay(4, 3, 1, { startDate: TODAY });
  stay(5, 1, 1, { endDate: TODAY }); // leaves today
  stay(6, 1, 1, { startDate: AFTER, endDate: '2030-06-09' }); // date-literal-ok: compared with TODAY, never with the clock
  stay(7, 1, 1, { kind: 'cancelled' });
  return db;
}

function today(db, { roles = ['admin'] } = {}) {
  const controller = buildController({
    planningDaysModel: planningDaysModel.create(db),
    detailOf: () => null,
    today: () => TODAY,
    dayEventsOfPlugins: () => [],
    isSasLive: () => false,
  });
  let body = null;
  controller.today({ user: { roles }, query: {} }, { json: (b) => { body = b; } });
  return body.daySummary.find((entry) => entry.key === 'guests');
}

test('rule 4 — the stays are those the count adds up, ordered by logement then id, leaving today out', () => {
  const guests = today(fixture());
  assert.deepEqual(guests.stays, [
    { reservationId: 2, clientName: 'Airbnb - Marie', propertyName: 'Estiva', guests: 2 },
    { reservationId: 3, clientName: 'Réservation #3', propertyName: 'Granja', guests: 0 },
    { reservationId: 4, clientName: 'Dupont Jean', propertyName: 'Granja', guests: 2 },
    { reservationId: 1, clientName: 'Dupont Jean', propertyName: 'Yourte', guests: 5 },
  ]);
  assert.equal(guests.count, guests.stays.reduce((sum, s) => sum + s.guests, 0));
});

test('rule 4 — a composed stay is one entry, named as its composer does and ordered under that name', (t) => {
  const ID = 'fake-composer';
  registry.configure({ isActive: (id) => id === ID, allows: () => true });
  createContext(ID, { db: null }).stayComposer({
    compose: () => null,
    displayOf: (_db, ids) => new Map(ids.includes(1) ? [[1, { propertyLabel: 'Domaine entier' }]] : []),
  });
  t.after(() => { registry.discard(ID); registry.reset(); });
  const guests = today(fixture());
  assert.deepEqual(guests.stays.map((s) => [s.reservationId, s.propertyName]), [[1, 'Domaine entier'], [2, 'Estiva'], [3, 'Granja'], [4, 'Granja']]);
});

test('no stay in progress: an empty list', () => {
  const db = testDb();
  assert.deepEqual(today(db).stays, []);
});

test('rule 8 — reception is sent no `stays` key', () => {
  const guests = today(fixture(), { roles: ['reception'] });
  assert.equal(guests.count, 9);
  assert.equal(Object.hasOwn(guests, 'stays'), false);
});
