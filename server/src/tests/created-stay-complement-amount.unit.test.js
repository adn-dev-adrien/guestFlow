// specs/sas/force-item-to-complement.md rule 18 (spec review 2026-10-27) — a stay created with a line
// routed to the complement stores that complement, and it is proven by the totals.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./reservationSaveFixture');

test('POST stores the complement of a line routed to it', () => {
  const id = f.createStay({ startDate: f.inDays(210), endDate: f.inDays(213), options: [{ optionId: 50, quantity: 1, inComplement: 1 }] });
  const row = f.rowOf(id);
  assert.equal(row.complementAmount, 80);
  assert.equal(Math.round((row.finalPrice - row.depositAmount - row.balanceAmount) * 100) / 100, 80);
});
