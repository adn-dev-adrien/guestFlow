// specs/plugins/plugins-phase-1-sdk.md rule 66 — the scheduler reads a moved session free, and a heating one without asking its heat-up.
// specs/guest-app/guest-bath-session-move.md rules 1-2 — the scheduler a guest's move reads: `ignoreSessions` (the session moved is not its own neighbour, in the slots as in
// the judgement) and `alreadyHeating` (the heat-up is not asked again of a session already heating; every other judgement stands).
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed } = require('./hourlySchedulingFixture');
const { createScheduler } = require('../scheduler');

const D12 = '2026-09-12'; // date-literal-ok: a day of the fixture's stay (hourlySchedulingFixture)
const NOW = new Date('2026-09-12T12:00:00+02:00'); // date-literal-ok: pinned clock of the pure judgement
const HEAT = 480;

function setup() {
  const ctx = seed({ hoursSold: 1, sessions: [{ date: D12, start: '17:00', end: '18:00' }], resource: { heatUpMinutes: HEAT } });
  const scheduler = createScheduler(ctx.db);
  const stay = { id: 500, startDate: ctx.reservation.startDate, endDate: ctx.reservation.endDate, checkInTime: '09:00', checkOutTime: '10:00' };
  return { ctx, scheduler, stay };
}
const stateOf = (found, start) => found.days.find((d) => d.date === D12).slots.find((s) => s.start === start).state;

test('ignoreSessions — the moved session holds its own slot no longer', () => {
  const { ctx, scheduler, stay } = setup();
  const args = { resourceId: ctx.resourceId, propertyId: ctx.reservation.propertyId, stay, now: NOW, heatFrom: new Date('2026-09-01T08:00:00+02:00') }; // date-literal-ok: pinned instants of a pure judgement
  const held = scheduler.slotsForStay(args);
  assert.equal(stateOf(held, '17:00'), 'taken');
  const freed = scheduler.slotsForStay({ ...args, ignoreSessions: [{ date: D12, start: '17:00' }] });
  assert.notEqual(stateOf(freed, '17:00'), 'taken');
});

test('alreadyHeating — no heat-up is asked again, the other judgements stand', () => {
  const { ctx, scheduler, stay } = setup();
  const ask = (sessions, extra = {}) => scheduler.validateSessions({
    resourceId: ctx.resourceId, propertyId: ctx.reservation.propertyId, stay, now: NOW, heatFrom: NOW, sessions, ignoreSessions: [{ date: D12, start: '17:00' }], ...extra,
  });
  const next = [{ date: D12, start: '18:00', end: '19:00' }];
  assert.equal(ask(next).ok, false, 'cold: the 8 h heat-up from now');
  assert.equal(ask(next, { alreadyHeating: true }).ok, true);
  assert.equal(ask([{ date: D12, start: '03:00', end: '04:00' }], { alreadyHeating: true }).ok, false, 'closed hours still refuse');
});
