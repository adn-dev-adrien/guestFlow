// specs/resources/resource-hourly-scheduling.md rule 19 (rule 7, loop r5 bath-slots-9) — a session the stay already holds survives a re-pricing fiche save even when
// today's resource settings (hours, grid, minimum) no longer accept it: it keeps its ticks, and removing it stays the operator's gesture.
const test = require('node:test');
const assert = require('node:assert/strict');
const { keepStoredSessions } = require('../utils/keepStoredSessions');

const DAY = '2026-12-11'; // date-literal-ok: a fixed day, the helper never reads the clock
const OLD = { date: DAY, start: '10:00', end: '11:00', ignitionDone: true };
const NEW = { date: DAY, start: '17:00', end: '18:00' };
const stored = (id) => (id === 7 ? [OLD] : []);

test('rule 7 — a stored session the pricing dropped is kept with its stored ticks, beside the priced one', () => {
  const priced = [{ resourceId: 7, quantity: 2, sessions: [NEW] }];
  const posted = [{ resourceId: 7, sessions: [{ date: DAY, start: '10:00', end: '11:00' }, NEW] }];
  const [line] = keepStoredSessions(priced, posted, stored);
  assert.deepEqual(line.sessions, [OLD, NEW]);
  assert.equal(line.quantity, 2);
});

test('rule 7 — a line priced with no session at all keeps the stored one (a party change alone)', () => {
  const priced = [{ resourceId: 7, quantity: 1 }];
  const posted = [{ resourceId: 7, sessions: [{ date: DAY, start: '10:00', end: '11:00', ignitionDone: false }] }];
  assert.deepEqual(keepStoredSessions(priced, posted, stored)[0].sessions, [OLD]);
});

test('rule 7 — a session the operator removed (not posted) stays gone, and a new unaccepted one is not invented', () => {
  const priced = [{ resourceId: 7, quantity: 1, sessions: [NEW] }];
  assert.deepEqual(keepStoredSessions(priced, [{ resourceId: 7, sessions: [NEW] }], stored)[0].sessions, [NEW]);
  const unknown = { date: DAY, start: '23:00', end: '23:30' };
  assert.deepEqual(keepStoredSessions(priced, [{ resourceId: 7, sessions: [NEW, unknown] }], stored)[0].sessions, [NEW]);
});

test('rule 7 — a session already priced is not duplicated, and another resource is untouched', () => {
  const priced = [{ resourceId: 7, quantity: 1, sessions: [OLD] }, { resourceId: 8, quantity: 1 }];
  const posted = [{ resourceId: 7, sessions: [OLD] }, { resourceId: 8, sessions: [OLD] }];
  const out = keepStoredSessions(priced, posted, stored);
  assert.deepEqual(out[0].sessions, [OLD]);
  assert.equal(out[1].sessions, undefined);
});
