// specs/resources/hourly-resource-quantity-and-sas-scheduling.md rule 37 — the free window is valued on the slices the first session's gross is priced in
// (loop dec2 r3 hourly-resources-d1): never walked alone, which cut it at the evening start where the gross does not.
const test = require('node:test');
const assert = require('node:assert/strict');

const { priceSessions } = require('../hourlyPricing');

const CFG = {
  dayRate: 30, eveningRate: 60, eveningStart: '19:15', slotMinutes: 60, anyStart: true,
};
const sessions = [{ date: '2099-07-10', start: '19:00', end: '21:00' }];

test('rule 37: a free window ending off the grid inside the slot holding the evening start owes no evening supplement (75 €, not 67,50 €)', () => {
  const out = priceSessions(sessions, CFG, 30);
  assert.deepEqual([out.grossPrice, out.freeValue, out.freeSupplement, out.totalPrice], [90, 15, 0, 75]);
});

test('rule 37: the pre-anyStart walk gives the same line', () => {
  assert.equal(priceSessions(sessions, { ...CFG, anyStart: false }, 30).totalPrice, 75);
});

test('rule 37: a free hour wholly in the evening still owes its supplement under anyStart', () => {
  const out = priceSessions([{ date: '2099-07-10', start: '20:00', end: '21:00' }], CFG, 60);
  assert.deepEqual([out.freeValue, out.freeSupplement, out.totalPrice], [30, 30, 30]);
});
