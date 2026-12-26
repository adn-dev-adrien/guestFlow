// specs/payments/reservation-refunds.md rule 35 (loop dec3 tourist-tax-4) — the excess of a collected complement that held only tax is a tax excess:
// the refund line is « Taxe de séjour », read from the complement's frozen split (`complementPaidSplit.taxCents`), never « Prestations complémentaires ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { overpaymentLinesOf } = require('../domains/pricing/utils/pricing/refunds/overpayment');

// 2 adults paid (tax 4,80 on the solde), +1 adult: a 2,40 complement of tax collected, then 1 adult: tax 2,40.
const base = {
  row: { balancePaid: 1 },
  capturedByPoste: { balance: { accommodation: 100, options: 0, resources: 0, touristTax: 4.8 } },
  quote: { finalPrice: 100, optionsTotal: 0, resourcesTotal: 0, touristTaxTotal: 2.4, complementCollectedExcessTtc: 2.4 },
  overpaymentTtc: 4.8,
  complementLeft: {},
};

test('a complement that collected only tax: its excess is on the tax, not on the prestations', () => {
  const lines = overpaymentLinesOf({ ...base, complementCaptured: { accommodation: 0, options: 0, resources: 0, touristTax: 2.4 } });
  assert.deepEqual(lines.map((l) => [l.bucket, l.amountTtc]), [['touristTax', 4.8]]);
});

test('no frozen split to read (adjusted complement): the excess keeps falling on the poste the stay still sells', () => {
  const lines = overpaymentLinesOf({ ...base, complementCaptured: null });
  assert.deepEqual(lines.map((l) => [l.bucket, l.amountTtc]).sort(), [['accommodation', 2.4], ['touristTax', 2.4]]);
});

test('tax unchanged, an option removed from a complement that also collected tax: nothing on the tax', () => {
  const lines = overpaymentLinesOf({
    row: { balancePaid: 1 },
    capturedByPoste: { balance: { accommodation: 100, options: 0, resources: 0, touristTax: 4.8 } },
    quote: { finalPrice: 100, optionsTotal: 0, resourcesTotal: 0, touristTaxTotal: 7.2, complementCollectedExcessTtc: 10 },
    overpaymentTtc: 10,
    complementLeft: { options: 10 },
    complementCaptured: { accommodation: 0, options: 10, resources: 0, touristTax: 2.4 },
  });
  assert.ok(!lines.some((l) => l.bucket === 'touristTax'));
  assert.equal(lines.reduce((t, l) => t + l.amountTtc, 0), 10);
});
