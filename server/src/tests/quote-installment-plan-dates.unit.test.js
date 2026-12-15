// specs/payments/quote-full-or-installments.md rule 9 — a plan created from the fiche takes the same dates as a devis: the first installment on the anchor (the creation
// day), the k-th of N on `anchor + round(k·T/N)`; the count stays editable between 2 and 12, and never above the days left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultDates, maxCountFor, MIN_COUNT, MAX_COUNT } = require('../domains/pricing/utils/installmentPlan');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const TODAY = todayIso();
const plus = (days) => addDaysToIsoDate(TODAY, days);

test('rule 9 — three installments over 90 days: today, +30, +60', () => {
  assert.deepEqual(defaultDates({ today: TODAY, startDate: plus(90) }, 3), [TODAY, plus(30), plus(60)]);
});

test('rule 9 — the k-th of N is `round(k·T/N)` days after the anchor, whatever N', () => {
  const context = { today: TODAY, startDate: plus(10) };
  assert.deepEqual(defaultDates(context, 4), [TODAY, plus(3), plus(5), plus(8)]);
  assert.equal(defaultDates(context, 2)[0], TODAY);
});

test('rule 9 — the count is editable from 2 to 12, and never above the days left before the arrival', () => {
  assert.equal(MIN_COUNT, 2);
  assert.equal(MAX_COUNT, 12);
  assert.equal(maxCountFor({ today: TODAY, startDate: plus(150) }), 12);
  assert.equal(maxCountFor({ today: TODAY, startDate: plus(5) }), 5);
  assert.equal(maxCountFor({ today: TODAY, startDate: TODAY }), 0);
});
