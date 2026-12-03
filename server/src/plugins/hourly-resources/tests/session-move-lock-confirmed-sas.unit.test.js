// specs/guest-app/guest-bath-session-move.md rule 8 — the arrival SAS: the commit that moves a session being lit answers 409 SESSION_MOVE_LOCKED first, passes once
// `confirmHeatingMove: true` rides on the step, and the moved session keeps « Démarrer » the same day and loses it on another.
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed } = require('./hourlySchedulingFixture');
const { createSasStep } = require('../sasStep');

const HEAT = 480;
const D12 = '2026-09-12'; // date-literal-ok: a day of the fixture's stay (hourlySchedulingFixture)
const D13 = '2026-09-13'; // date-literal-ok: the day after D12
const at = (day, time) => new Date(`${day}T${time}:00+02:00`);
const stored = () => [{ date: D12, start: '17:00', end: '18:00', ignitionDone: true }];
const stepAt = (ctx, now) => createSasStep({ scheduling: () => ctx.scheduling, reservations: {}, now: () => now }).hook;
const block = (ctx, date, start, end) => ({ resourceId: ctx.resourceId, date, start, end });
const sessionsOf = (ctx) => JSON.parse(ctx.db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = 500').get().sessions);

test('rule 8 — the confirmed commit passes the lock; the same day keeps the tick', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored(), resource: { heatUpMinutes: HEAT } });
  const hook = stepAt(ctx, at(D12, '12:00'));
  const payload = { blocks: [block(ctx, D12, '18:00', '19:00')], resourceIds: [ctx.resourceId] };
  assert.equal(hook.validate(ctx.reservation, payload).status, 409);
  const confirmed = { ...payload, confirmHeatingMove: true };
  assert.notEqual(hook.validate(ctx.reservation, confirmed).body && hook.validate(ctx.reservation, confirmed).body.error, 'SESSION_MOVE_LOCKED');
  hook.write(ctx.db, ctx.reservation, confirmed);
  assert.deepEqual(sessionsOf(ctx).map((s) => [s.start, s.ignitionDone]), [['18:00', true]]);
});

test('rule 8 — moved to another day, the tick is cleared; a flag that is not true is no confirmation', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored(), resource: { heatUpMinutes: HEAT } });
  const hook = stepAt(ctx, at(D12, '12:00'));
  const payload = { blocks: [block(ctx, D13, '17:00', '18:00')], resourceIds: [ctx.resourceId] };
  assert.equal(hook.validate(ctx.reservation, { ...payload, confirmHeatingMove: 'true' }).status, 409);
  hook.write(ctx.db, ctx.reservation, { ...payload, confirmHeatingMove: true });
  assert.deepEqual(sessionsOf(ctx).map((s) => [s.date, s.ignitionDone]), [[D13, undefined]]);
});
