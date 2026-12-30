const test = require('node:test');
const assert = require('node:assert/strict');

const planningDaysModel = require('../domains/calendar/models/planningDaysModel');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { testDb, insertRow } = require('./testDb');

// specs/tech/test-suite-diet.md rule 6 — moved here from the E2E `dashboard/next-arrival` (API-only).
// specs/planning/dashboard-planning-scroll.md rules 5-6 and specs/planning/dashboard-upcoming-events.md rule 12 — GET /api/planning/today
// answers the events of the day in one payload (moved from the E2E `dashboard/next-arrival`).
test('rules 5-6 — the home gets `today`, `events`, `daySummary`, `inProgress` and `nextArrival` in one payload', () => {
  const db = testDb();
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'reservations', { id: 1, kind: 'reservation', propertyId: 1, clientId: 1, startDate: '2026-11-06', endDate: '2026-11-09' }); // date-literal-ok: the controller is given its own day
  const controller = buildController({
    planningDaysModel: planningDaysModel.create(db),
    detailOf: (id) => ({ id, kind: 'detailed', startDate: '2026-11-06', options: [], totalPrice: 100, checkInDone: 0 }), // date-literal-ok: the controller is given its own day
    today: () => '2026-10-28', // date-literal-ok: the controller is given its own day
    dayEventsOfPlugins: () => [],
  });
  let body = null;
  controller.today({ user: { roles: ['admin'] }, query: {} }, { json: (b) => { body = b; } });
  assert.deepEqual(Object.keys(body).sort(), ['daySummary', 'events', 'inProgress', 'nextArrival', 'today']);
  assert.ok(Array.isArray(body.events));
  assert.equal(body.nextArrival.date, '2026-11-06'); // date-literal-ok: the controller is given its own day
});
