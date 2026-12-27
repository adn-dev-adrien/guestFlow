// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 42 and specs/resources/resource-ignition-task.md rule 9 — the arrival SAS's « Planifier » step replaces the stay's sessions: a locked session (its
// ignition time passed, or its « Démarrer » ticked) is refused when the blocks move it, and keeps its ticks when the blocks leave it where it is.
const test = require('node:test');
const assert = require('node:assert/strict');
const { seed } = require('./hourlySchedulingFixture');
const { createSasStep } = require('../sasStep');

const HEAT = 480; // 8 h
const D12 = '2026-09-12'; // date-literal-ok: a day of the fixture's stay (hourlySchedulingFixture), compared with no calendar
const D13 = '2026-09-13'; // date-literal-ok: the day after D12
const D02 = '2026-09-02'; // date-literal-ok: ten days before D12
const stored = (extra = {}) => [{ date: D12, start: '17:00', end: '18:00', ...extra }];
const at = (day, time) => new Date(`${day}T${time}:00+02:00`); // September: UTC+2
const stepAt = (ctx, now) => createSasStep({ scheduling: () => ctx.scheduling, reservations: {}, now: () => now }).hook;
const block = (ctx, date, start, end) => ({ resourceId: ctx.resourceId, date, start, end });
const sessionsOf = (ctx) => JSON.parse(ctx.db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = 500').get().sessions);

test('rule 9 — before the ignition time and unticked, the SAS moves a session', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored(), resource: { heatUpMinutes: HEAT } });
  const verdict = stepAt(ctx, at(D12, '08:59')).validate(ctx.reservation, { blocks: [block(ctx, D13, '17:00', '18:00')], resourceIds: [ctx.resourceId] });
  assert.notEqual(verdict.body && verdict.body.error, 'SESSION_MOVE_LOCKED');
});

test('rule 9 — from the ignition time on, moving it is refused 409 SESSION_MOVE_LOCKED', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored(), resource: { heatUpMinutes: HEAT } });
  const hook = stepAt(ctx, at(D12, '09:00'));
  for (const moved of [block(ctx, D13, '17:00', '18:00'), block(ctx, D12, '18:00', '19:00')]) {
    const verdict = hook.validate(ctx.reservation, { blocks: [moved], resourceIds: [ctx.resourceId] });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.status, 409);
    assert.equal(verdict.body.error, 'SESSION_MOVE_LOCKED');
    assert.equal(verdict.body.message, 'La séance est déjà en chauffe : l’heure ne peut plus être changée.');
  }
});

test('rule 9 — a ticked « Démarrer » refuses the move before the ignition time', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored({ ignitionDone: true }), resource: { heatUpMinutes: HEAT } });
  const verdict = stepAt(ctx, at(D02, '09:00')).validate(ctx.reservation, { blocks: [block(ctx, D13, '17:00', '18:00')], resourceIds: [ctx.resourceId] });
  assert.equal(verdict.status, 409);
});

test('rule 9 — a locked session left where it is, or removed, passes', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored({ ignitionDone: true }), resource: { heatUpMinutes: HEAT } });
  const lockedMove = (blocks) => ctx.scheduling.lockedMove({ reservation: ctx.reservation, blocks, resourceIds: [ctx.resourceId], now: at(D12, '12:00') });
  assert.equal(lockedMove([block(ctx, D12, '17:00', '18:00')]), null);
  assert.equal(lockedMove([]), null);
});

test('rule 9 — a resource the picker did not show is not judged', () => {
  const ctx = seed({ hoursSold: 1, sessions: stored({ ignitionDone: true }), resource: { heatUpMinutes: HEAT } });
  assert.equal(ctx.scheduling.lockedMove({ reservation: ctx.reservation, blocks: [], resourceIds: [], now: at(D12, '12:00') }), null);
});

test('rule 9 — the commit keeps the ticks of a session it leaves where it is', () => {
  const ctx = seed({ hoursSold: 2, sessions: stored({ done: true, ignitionDone: true }), resource: { heatUpMinutes: HEAT } });
  stepAt(ctx, at(D12, '12:00')).write(ctx.db, ctx.reservation, {
    blocks: [block(ctx, D12, '17:00', '18:00'), block(ctx, D13, '17:00', '18:00')], resourceIds: [ctx.resourceId],
  });
  assert.deepEqual(sessionsOf(ctx), [
    { date: D12, start: '17:00', end: '18:00', done: true, ignitionDone: true },
    { date: D13, start: '17:00', end: '18:00' },
  ]);
});

test('rule 9 — lengthening a ticked session keeps its ticks, so the lock stays: a later move is refused', () => {
  const ctx = seed({ hoursSold: 2, sessions: stored({ ignitionDone: true }), resource: { heatUpMinutes: HEAT } });
  stepAt(ctx, at(D02, '09:00')).write(ctx.db, ctx.reservation, { blocks: [block(ctx, D12, '17:00', '19:00')], resourceIds: [ctx.resourceId] });
  assert.deepEqual(sessionsOf(ctx), [{ date: D12, start: '17:00', end: '19:00', ignitionDone: true }]);
  const verdict = stepAt(ctx, at(D02, '09:00')).validate(ctx.reservation, { blocks: [block(ctx, D13, '17:00', '19:00')], resourceIds: [ctx.resourceId] });
  assert.equal(verdict.status, 409);
  assert.equal(verdict.body.error, 'SESSION_MOVE_LOCKED');
});
