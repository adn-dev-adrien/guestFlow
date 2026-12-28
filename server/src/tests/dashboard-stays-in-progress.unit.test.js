const test = require('node:test');
const assert = require('node:assert/strict');

const planningDaysModel = require('../domains/calendar/models/planningDaysModel');
const { buildController } = require('../domains/calendar/controllers/planningController');
const { testDb, insertRow } = require('./testDb');

// specs/planning/dashboard-day-strip-and-key-figures.md rule 14 — GET /api/planning/today's `inProgress`: the stays begun
// before today and leaving after it, the soonest departure first; today's arrivals and departures stay in `events`.

const DAY = '2026-10-28';

test('rule 14 — begun before today, leaving after it, soonest departure first; arrivals, departures, devis and cancelled left out', () => {
  const db = testDb();
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  const add = (id, startDate, endDate, kind = 'reservation') => insertRow(db, 'reservations', { id, kind, propertyId: 1, clientId: 1, startDate, endDate });
  add(1, '2026-10-20', '2026-11-05');
  add(2, '2026-10-26', '2026-10-30');
  add(3, DAY, '2026-10-31');
  add(4, '2026-10-25', DAY);
  add(5, '2026-10-25', '2026-10-30', 'devis');
  add(6, '2026-10-25', '2026-10-30', 'cancelled');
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
