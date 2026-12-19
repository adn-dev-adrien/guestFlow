const test = require('node:test');
const assert = require('node:assert/strict');

const planningDaysModel = require('../domains/calendar/models/planningDaysModel');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { testDb, insertRow } = require('./testDb');

// specs/planning/planning-two-views.md rule 12 — `propertyId` keeps one property's lines on /api/planning/days.

function days(query) {
  const db = testDb();
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'properties', { id: 2, name: 'Studio' });
  insertRow(db, 'reservations', { id: 7, propertyId: 1, clientId: 1, startDate: '2026-10-28', endDate: '2026-10-30' }); // date-literal-ok: the clock is injected, nothing compares with the real today
  insertRow(db, 'reservations', { id: 8, propertyId: 2, clientId: 1, startDate: '2026-10-28', endDate: '2026-10-30' }); // date-literal-ok: the clock is injected, nothing compares with the real today
  insertRow(db, 'reservations', { id: 9, propertyId: 2, clientId: 1, startDate: '2026-10-26', endDate: '2026-10-28' }); // date-literal-ok: the clock is injected, nothing compares with the real today
  const seen = {};
  const controller = buildController({
    planningDaysModel: planningDaysModel.create(db),
    detailOf: (id) => ({ id, propertyId: id === 7 ? 1 : 2, startDate: '2026-10-28', endDate: '2026-10-30', firstName: 'Jean', lastName: 'Dupont' }), // date-literal-ok: the clock is injected, nothing compares with the real today
    today: () => '2026-10-28', // date-literal-ok: the clock is injected, nothing compares with the real today
    breakfastModel: { breakfastByDate: (args) => { seen.breakfast = args; return {}; } },
    planningOptionCardsModel: { cardsInRange: (args) => { seen.options = args; return {}; } },
    planningAlertsModel: { alertsInRange: () => ({ arrivals: {}, departures: {} }) },
  });
  let body;
  controller.days({ user: { roles: ['admin'] }, query: { from: '2026-10-28', to: '2026-10-28', ...query } }, { status() { return this; }, json(b) { body = b; return this; } }); // date-literal-ok: the clock is injected, nothing compares with the real today
  return { day: body.days[0], seen };
}

test('without propertyId every property shows', () => {
  const { day } = days({});
  assert.deepEqual(day.arrivals.map((a) => a.id).sort(), [7, 8]);
  assert.deepEqual(day.departures.map((d) => d.id), [9]);
});

test('propertyId keeps that property\'s arrivals and departures and is passed to the option and breakfast reads', () => {
  const { day, seen } = days({ propertyId: '2' });
  assert.deepEqual(day.arrivals.map((a) => a.id), [8]);
  assert.deepEqual(day.departures.map((d) => d.id), [9]);
  assert.equal(seen.options.propertyId, 2);
  assert.equal(seen.breakfast.propertyId, 2);
  assert.deepEqual(days({ propertyId: '1' }).day.departures, []);
});

test('a non-numeric propertyId is ignored', () => {
  const { day, seen } = days({ propertyId: 'abc' });
  assert.equal(day.arrivals.length, 2);
  assert.equal(seen.options.propertyId, null);
});
