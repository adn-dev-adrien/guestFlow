const test = require('node:test');
const assert = require('node:assert/strict');

const { computeTouristTaxBreakdown } = require('../domains/pricing/utils/pricing');

const {
  getMonthBounds,
} = require('../domains/finance/utils/financeCalcs');

test('getMonthBounds returns correct month boundaries', () => {
  const bounds = getMonthBounds('2026-03');
  assert.deepEqual(bounds, { start: '2026-03-01', endExclusive: '2026-04-01' });
});

test('getMonthBounds rejects invalid formats', () => {
  assert.equal(getMonthBounds('2026-3'), null);
  assert.equal(getMonthBounds('bad-value'), null);
  assert.equal(getMonthBounds('2026-13'), null);
});

test('percentage tourist tax uses average HT night rate per occupant and taxes adults only', () => {
  const breakdown = computeTouristTaxBreakdown({
    touristTaxMode: 'percentage_accommodation',
    touristTaxPercentage: 5,
    touristTaxDepartmentPercentage: 10,
    nights: 3,
    adults: 5,
    occupants: 10,
    accommodationAmountTtc: 360,
    accommodationVatRate: 20,
  });

  assert.equal(breakdown.touristTaxPricePerNightHt, 100);
  assert.equal(breakdown.touristTaxPerOccupantNightPriceHt, 10);
  assert.equal(breakdown.touristTaxUnitAmount, 0.55);
  assert.equal(breakdown.touristTaxTotal, 8.25);
});
