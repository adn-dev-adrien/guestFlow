// specs/payments/quote-full-or-installments.md rule 9 — a plan created from the fiche takes the same dates as a devis: the first installment on the anchor (the creation
// day), the k-th of N on `anchor + round(k·T/N)`; the count stays editable between 2 and 12, and never above the days left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultDates, maxCountFor, MIN_COUNT, MAX_COUNT } = require('../utils/installmentPlan');

test('rule 9 — three installments over 90 days: today, +30, +60', () => {
  assert.deepEqual(defaultDates({ today: '2027-01-01', startDate: '2027-04-01' }, 3), ['2027-01-01', '2027-01-31', '2027-03-02']);
});

test('rule 9 — the k-th of N is `round(k·T/N)` days after the anchor, whatever N', () => {
  const context = { today: '2027-01-01', startDate: '2027-01-11' };
  assert.deepEqual(defaultDates(context, 4), ['2027-01-01', '2027-01-04', '2027-01-06', '2027-01-09']);
  assert.equal(defaultDates(context, 2)[0], '2027-01-01');
});

test('rule 9 — the count is editable from 2 to 12, and never above the days left before the arrival', () => {
  assert.equal(MIN_COUNT, 2);
  assert.equal(MAX_COUNT, 12);
  assert.equal(maxCountFor({ today: '2027-01-01', startDate: '2027-06-01' }), 12);
  assert.equal(maxCountFor({ today: '2027-01-01', startDate: '2027-01-06' }), 5);
  assert.equal(maxCountFor({ today: '2027-01-01', startDate: '2027-01-01' }), 0);
});
