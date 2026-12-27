// specs/resources/resource-ignition-task.md rule 9 — when a bath session may no longer be moved: its ignition time (start minus the heat-up) has
// passed, or its « Démarrer » is ticked, even before that time. The pure rule; the paths that move a session have a file each.
const test = require('node:test');
const assert = require('node:assert/strict');
const lock = require('../domains/reservations/utils/sessionMoveLock');

// Every day below is a fixed winter day the pinned clocks are built on (Paris is UTC+1 in December), compared with no calendar.
const D11 = '2026-12-11'; // date-literal-ok: a fixed day the pinned clocks are built on
const D12 = '2026-12-12'; // date-literal-ok: the day after D11
const D01 = '2026-12-01'; // date-literal-ok: ten days before D11
const D20 = '2026-12-20'; // date-literal-ok: a later day
const D21 = '2026-12-21'; // date-literal-ok: the day after D20
const SUMMER = '2026-07-11'; // date-literal-ok: a fixed summer day (UTC+2)
const SUMMER_EVE = '2026-07-10'; // date-literal-ok: the day before SUMMER
const at = (day, time) => new Date(`${day}T${time}:00+01:00`);
const SESSION = { date: D11, start: '09:00' };
const HEAT = 480; // 8 h: ignition at 01:00 on the 11th

test('rule 9 — before the ignition time and unticked, a session is free to move', () => {
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at(D11, '00:59') }), false);
});

test('rule 9 — from the ignition time on, it is locked, to the minute', () => {
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at(D11, '01:00') }), true);
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at(D11, '09:30') }), true);
  assert.equal(lock.isLocked({ ...SESSION, heatUpMinutes: HEAT, now: at(D12, '10:00') }), true);
});

test('rule 9 — a ticked « Démarrer » locks the session even days before the ignition time', () => {
  assert.equal(lock.isLocked({ ...SESSION, ignited: true, heatUpMinutes: HEAT, now: at(D01, '08:00') }), true);
});

test('rule 9 — the ignition time is read on the Paris wall clock, summer and winter', () => {
  const summer = { date: SUMMER, start: '09:00', heatUpMinutes: HEAT };
  // 00:59 Paris = 22:59 UTC the day before; 01:00 Paris = 23:00 UTC.
  assert.equal(lock.isLocked({ ...summer, now: new Date(`${SUMMER_EVE}T22:59:00Z`) }), false);
  assert.equal(lock.isLocked({ ...summer, now: new Date(`${SUMMER_EVE}T23:00:00Z`) }), true);
});

test('rule 9 — a resource with no heat-up locks at the start of the session', () => {
  assert.equal(lock.isLocked({ date: D11, start: '18:00', heatUpMinutes: 0, now: at(D11, '17:59') }), false);
  assert.equal(lock.isLocked({ date: D11, start: '18:00', heatUpMinutes: 0, now: at(D11, '18:00') }), true);
  assert.equal(lock.isLocked({ date: D11, start: '18:00', now: at(D11, '17:00') }), false);
});

const now = at(D11, '12:00');
const done = { date: D11, start: '09:00', end: '10:00', ignitionDone: true };
const future = { date: D20, start: '15:00', end: '16:00' };

test('rule 9 — moving a locked session is found, removing it or leaving it is not', () => {
  assert.deepEqual(lock.firstLockedMove({ stored: [done], next: [{ date: D12, start: '09:00', end: '10:00' }], heatUpMinutes: HEAT, now }), done);
  assert.deepEqual(lock.firstLockedMove({ stored: [done], next: [{ date: D11, start: '11:00', end: '12:00' }], heatUpMinutes: HEAT, now }), done);
  assert.equal(lock.firstLockedMove({ stored: [done], next: [], heatUpMinutes: HEAT, now }), null);
  assert.equal(lock.firstLockedMove({ stored: [done], next: [{ ...done, ignitionDone: undefined }], heatUpMinutes: HEAT, now }), null);
  assert.equal(lock.firstLockedMove({ stored: [done], next: [{ date: D11, start: '09:00', end: '11:00' }], heatUpMinutes: HEAT, now }), null, 'a longer session keeps its start: not a move');
});

test('rule 9 — an unlocked session moves freely; a locked one that disappears with any new session is refused, whatever else goes', () => {
  assert.equal(lock.firstLockedMove({ stored: [future], next: [{ date: D21, start: '15:00', end: '16:00' }], heatUpMinutes: HEAT, now }), null);
  // The locked session is removed and a free one disappears: the one new session is no longer taken for the free one's move.
  assert.deepEqual(lock.firstLockedMove({ stored: [done, future], next: [{ date: D21, start: '15:00', end: '16:00' }], heatUpMinutes: HEAT, now }), done);
  // Removing the free session alone, or both, brings nothing new: not a move.
  assert.equal(lock.firstLockedMove({ stored: [done, future], next: [{ ...done, ignitionDone: undefined }], heatUpMinutes: HEAT, now }), null);
  assert.equal(lock.firstLockedMove({ stored: [done, future], next: [], heatUpMinutes: HEAT, now }), null);
  // The locked session stays where it is while the free one moves: not a move of the locked one.
  assert.equal(lock.firstLockedMove({ stored: [done, future], next: [{ ...done }, { date: D21, start: '15:00', end: '16:00' }], heatUpMinutes: HEAT, now }), null);
});

test('rule 9 — a time-only lock (not ticked) moved while a free session is removed is refused too', () => {
  const lit = { date: D11, start: '09:00', end: '10:00' }; // unticked, ignition time passed at 12:00
  assert.deepEqual(lock.firstLockedMove({
    stored: [lit, future],
    next: [{ date: D12, start: '09:00', end: '10:00' }],
    heatUpMinutes: HEAT,
    now,
  }), lit);
});

test('rule 9 — by resource: a line of another resource never lends its new sessions', () => {
  const stored = { 1: [done], 2: [] };
  const moved = lock.firstLockedMoveOfLines([
    { resourceId: 1, sessions: [] },
    { resourceId: 2, sessions: [{ date: D12, start: '09:00', end: '10:00' }] },
  ], { storedOf: (id) => stored[id], heatUpOf: () => HEAT, now });
  assert.equal(moved, null);
  assert.deepEqual(lock.firstLockedMoveOfLines([
    { resourceId: 1, sessions: [{ date: D12, start: '09:00', end: '10:00' }] },
  ], { storedOf: (id) => stored[id], heatUpOf: () => HEAT, now }), { resourceId: 1, date: D11, start: '09:00' });
});

test('rule 9 — the refusal is a 409 body with the sentence and the code', () => {
  assert.equal(lock.CODE, 'SESSION_MOVE_LOCKED');
  assert.equal(lock.MESSAGE, 'La séance est déjà en chauffe : l’heure ne peut plus être changée.');
  assert.deepEqual(lock.refusalBody(null), { error: lock.MESSAGE, code: lock.CODE });
});

test('rule 9 — a posted session carrying the tick pairs with a ticked removed one: removing a free session does not hide the move', () => {
  // date-literal-ok: a fixed day of the pairing case, compared with no calendar
  const now = new Date('2026-09-12T12:00:00+02:00');
  const stored = [{ date: '2026-09-12', start: '17:00', ignitionDone: true }, { date: '2026-09-13', start: '17:00' }]; // date-literal-ok: fixed days of the pairing case
  const moved = lock.firstLockedMove({ stored, next: [{ date: '2026-09-12', start: '20:00', ignitionDone: true }], heatUpMinutes: 0, now }); // date-literal-ok: same case
  assert.equal(moved && moved.start, '17:00');
});
