const test = require('node:test');
const assert = require('node:assert/strict');

const planningDaysModel = require('../domains/calendar/models/planningDaysModel');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { testDb, insertRow } = require('./testDb');
const { addDays } = require('../shared/dateDays');

// specs/planning/dashboard-day-strip-and-key-figures.md rule 14 — GET /api/planning/today's `inProgress`: the stays begun
// before today and leaving after it, the soonest departure first; today's arrivals and departures stay in `events`.

const DAY = '2026-10-28'; // date-literal-ok: the controller's `today` is injected, the real calendar is never read
const d = (n) => addDays(DAY, n);

test('rule 14 — begun before today, leaving after it, soonest departure first; arrivals, departures, devis and cancelled left out', () => {
  const db = testDb();
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  const add = (id, startDate, endDate, kind = 'reservation') => insertRow(db, 'reservations', { id, kind, propertyId: 1, clientId: 1, startDate, endDate });
  add(1, d(-8), d(8));
  add(2, d(-2), d(2));
  add(3, DAY, d(3));
  add(4, d(-3), DAY);
  add(5, d(-3), d(2), 'devis');
  add(6, d(-3), d(2), 'cancelled');
  const controller = buildController({
    planningDaysModel: planningDaysModel.create(db),
    detailOf: (id) => db.prepare('SELECT id, startDate, endDate FROM reservations WHERE id = ?').get(id),
    today: () => DAY,
    dayEventsOfPlugins: () => [],
  });
  let body = null;
  controller.today({ user: { roles: ['admin'] }, query: {} }, { json: (b) => { body = b; return b; } });
  assert.deepEqual(body.inProgress.map((s) => s.reservation.id), [2, 1]);
  assert.equal(body.inProgress[0].key, 'stay-2');
  assert.match(body.inProgress[0].untilLabel, /^jusqu'au /);
  assert.ok(body.events.some((e) => e.kind === 'arrival' && e.reservation.id === 3));
});
