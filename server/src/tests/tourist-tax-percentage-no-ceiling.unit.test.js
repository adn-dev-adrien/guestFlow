// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 20 (loop r1 C9, Adrien's decision of 2026-11-28) — the percentage
// mode has no ceiling: the unit stays the commune's rate times the price per occupant and night, plus the department's share,
// however high that price is. Accepted rule, not a defect.
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeTouristTaxBreakdown } = require('../domains/pricing/utils/pricing/touristTax');

test('rule 20 — a high nightly price per occupant is taxed at the rate, with no ceiling per person and night', () => {
  const out = computeTouristTaxBreakdown({
    touristTaxMode: 'percentage_accommodation', touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10,
    nights: 3, adults: 2, occupants: 2, accommodationAmountTtc: 3000, accommodationVatRate: 10,
    touristTaxCap: 2.3,
  });
  // 3000 TTC / 1.10 = 2727.27 HT, over 3 nights and 2 occupants = 454.55 per occupant and night: 5 % = 22.73, + 10 % department.
  assert.equal(out.touristTaxMunicipalUnitAmount, 22.73);
  assert.equal(out.touristTaxUnitAmount, 25);
  assert.equal(out.touristTaxTotal, 150);
});
