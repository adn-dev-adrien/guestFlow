// specs/resources/resource-ignition-task.md rule 9 — when a bath session may no longer be moved: its ignition time (start minus the heat-up) has
// passed, or its « Démarrer » is ticked, even before that time. The pure rule; the paths that move a session have a file each.
const test = require('node:test');
const assert = require('node:assert/strict');
const lock = require('../utils/sessionMoveLock');

// 2026-12-10 is a winter day: Paris is UTC+1.
const at = (paris) => new Date(`${paris}:00+01:00`);
const SESSION = { date: '2026-12-11', start: '09:00' };
const HEAT = 480; // 8 h: ignition at 01:00 on the 11th

test('rule 9 — before the ignition time and unticked, a session is free to move', () => {
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at('2026-12-11T00:59') }), false);
});

test('rule 9 — from the ignition time on, it is locked, to the minute', () => {
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at('2026-12-11T01:00') }), true);
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at('2026-12-11T09:30') }), true);
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at('2026-12-12T10:00') }), true);
});

test('rule 9 — a ticked « Démarrer » locks the session even days before the ignition time', () => {
  assert.equal(lock.isLocked({ ...SESSION, ignited: true, heatUpMinutes: HEAT, now: at('2026-12-01T08:00') }), true);
});

test('rule 9 — the ignition time is read on the Paris wall clock, summer and winter', () => {
  const summer = { date: '2026-07-11', start: '09:00', heatUpMinutes: HEAT };
  // 2026-07-11 00:59 Paris = 22:59 UTC the day before; 01:00 Paris = 23:00 UTC.
  assert.equal(lock.isLocked({ ...summer, now: new Date('2026-07-10T22:59:00Z') }), false);
  assert.equal(lock.isLocked({ ...summer, now: new Date('2026-07-10T23:00:00Z') }), true);
});

test('rule 9 — a resource with no heat-up locks at the start of the session', () => {
  assert.equal(lock.isLocked({ date: '2026-12-11', start: '18:00', heatUpMinutes: 0, now: at('2026-12-11T17:59') }), false);
  assert.equal(lock.isLocked({ date: '2026-12-11', start: '18:00', heatUpMinutes: 0, now: at('2026-12-11T18:00') }), true);
  assert.equal(lock.isLocked({ date: '2026-12-11', start: '18:00', now: at('2026-12-11T17:00') }), false);
});

const now = at('2026-12-11T12:00');
const done = { date: '2026-12-11', start: '09:00', end: '10:00', ignitionDone: true };
const future = { date: '2026-12-20', start: '15:00', end: '16:00' };

test('rule 9 — moving a locked session is found, removing it or leaving it is not', () => {
  assert.deepEqual(lock.firstLockedMove({ stored: [done], next: [{ date: '2026-12-12', start: '09:00', end: '10:00' }], heatUpMinutes: HEAT, now }), done);
  assert.deepEqual(lock.firstLockedMove({ stored: [done], next: [{ date: '2026-12-11', start: '11:00', end: '12:00' }], heatUpMinutes: HEAT, now }), done);
  assert.equal(lock.firstLockedMove({ stored: [done], next: [], heatUpMinutes: HEAT, now }), null);
  assert.equal(lock.firstLockedMove({ stored: [done], next: [{ ...done, ignitionDone: undefined }], heatUpMinutes: HEAT, now }), null);
  assert.equal(lock.firstLockedMove({ stored: [done], next: [{ date: '2026-12-11', start: '09:00', end: '11:00' }], heatUpMinutes: HEAT, now }), null, 'a longer session keeps its start: not a move');
});

test('rule 9 — an unlocked session moves freely, and takes the new session before a locked one is refused', () => {
  assert.equal(lock.firstLockedMove({ stored: [future], next: [{ date: '2026-12-21', start: '15:00', end: '16:00' }], heatUpMinutes: HEAT, now }), null);
  // The locked session is removed, the unlocked one moves: one new session, taken for the unlocked one's move.
  assert.equal(lock.firstLockedMove({ stored: [done, future], next: [{ date: '2026-12-21', start: '15:00', end: '16:00' }], heatUpMinutes: HEAT, now }), null);
  // Two new sessions for one unlocked one gone: the second can only be the locked one's new place.
  assert.deepEqual(lock.firstLockedMove({
    stored: [done, future],
    next: [{ date: '2026-12-21', start: '15:00', end: '16:00' }, { date: '2026-12-12', start: '09:00', end: '10:00' }],
    heatUpMinutes: HEAT,
    now,
  }), done);
});

test('rule 9 — by resource: a line of another resource never lends its new sessions', () => {
  const stored = { 1: [done], 2: [] };
  const moved = lock.firstLockedMoveOfLines([
    { resourceId: 1, sessions: [] },
    { resourceId: 2, sessions: [{ date: '2026-12-12', start: '09:00', end: '10:00' }] },
  ], { storedOf: (id) => stored[id], heatUpOf: () => HEAT, now });
  assert.equal(moved, null);
  assert.deepEqual(lock.firstLockedMoveOfLines([
    { resourceId: 1, sessions: [{ date: '2026-12-12', start: '09:00', end: '10:00' }] },
  ], { storedOf: (id) => stored[id], heatUpOf: () => HEAT, now }), { resourceId: 1, date: '2026-12-11', start: '09:00' });
});

test('rule 9 — the refusal is a 409 body with the sentence and the code', () => {
  assert.equal(lock.CODE, 'SESSION_MOVE_LOCKED');
  assert.equal(lock.MESSAGE, 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.');
  assert.deepEqual(lock.refusalBody(null), { error: lock.MESSAGE, code: lock.CODE });
});
