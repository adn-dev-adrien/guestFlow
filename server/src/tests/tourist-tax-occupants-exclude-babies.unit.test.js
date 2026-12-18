// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 8 — a baby is not an occupant for the
// divisor.
//
// The engine divided the nightly cost by `adults + children + teens + babies`, and dividing by more
// occupants LOWERS the tax. The office's own form was filed with 4 occupants on a stay where the
// engine counted 5 (3 adults, 1 child, 1 baby), so every stay with a cot was billed short. The cot is
// still sold — this is the divisor, not the sale.

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote, computeTouristTaxBreakdown } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property } = require('./testDb');

function createDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, depositPercent: 0, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00', touristTaxPerDayPerPerson: 0,
    touristTaxMode: 'percentage_accommodation', touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10, touristTaxFixedAmount: 0,
    basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay', depositEnabled: 1,
    name: 'Aventura lodge',
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 110, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' });
  return db;
}

// 3 nights × 110 € = 330 € TTC → 300 € HT.
const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 3, children: 1, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

test('adding a baby to a party does not change the tax', () => {
  const db = createDb();
  const withoutBaby = calculateReservationQuote({ ...BASE, db });
  const withBaby = calculateReservationQuote({ ...BASE, db, babies: 1 });

  assert.equal(withoutBaby.touristTaxOccupantsCount, 4);
  assert.equal(withBaby.touristTaxOccupantsCount, 4, 'the baby is not an occupant');
  assert.equal(withBaby.touristTaxTotal, withoutBaby.touristTaxTotal);
  db.close();
});

test('the divisor is adults + children + teens, and the caption says so', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, adults: 2, children: 1, teens: 1, babies: 2 });

  assert.equal(q.touristTaxOccupantsCount, 4);
  assert.equal(q.touristTaxPricePerNightHt, 100);          // 330 ÷ 3 ÷ 1,10
  assert.equal(q.touristTaxPerOccupantNightPriceHt, 25);   // 100 ÷ 4
  assert.equal(q.touristTaxUnitAmount, 1.38);              // 1,25 + 0,13
  assert.equal(q.touristTaxTotal, 8.28);                   // × 3 nuits × 2 adultes
  assert.match(q.touristTaxLabel, /÷ 4 occupants/);
  db.close();
});

// The Marchand declaration of August 2026: 3 adults, 1 child, 1 baby, filed with 4 occupants.
// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 9 — the taxable-person count is unchanged:
// the adults pay, whoever else shares the night. Only the divisor moved.
test('a party of adults-only is unaffected — the rule only removes babies', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, adults: 4, children: 0, teens: 0, babies: 0 });
  assert.equal(q.touristTaxOccupantsCount, 4);
  db.close();
});

// The breakdown helper keeps taking the divisor it is given: the caller resolves rule 8, so a frozen
// stay can be replayed with the divisor it was frozen with (rule 12).
test('computeTouristTaxBreakdown divides by the occupants it is handed', () => {
  const withFive = computeTouristTaxBreakdown({
    touristTaxMode: 'percentage_accommodation', touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10,
    nights: 3, adults: 2, occupants: 5, accommodationAmountTtc: 330, accommodationVatRate: 10,
  });
  const withFour = computeTouristTaxBreakdown({
    touristTaxMode: 'percentage_accommodation', touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10,
    nights: 3, adults: 2, occupants: 4, accommodationAmountTtc: 330, accommodationVatRate: 10,
  });
  assert.equal(withFive.touristTaxPerOccupantNightPriceHt, 20);
  assert.equal(withFour.touristTaxPerOccupantNightPriceHt, 25);
  assert.ok(withFour.touristTaxTotal > withFive.touristTaxTotal, 'fewer occupants → more tax');
});

test('a cot is still billed — the baby leaves the divisor, not the sale', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db, babies: 1, babyBeds: 1 });
  // The cot supplement lives in its own spec (baby-bed-supplement.md); what matters here is that the
  // divisor ignored the baby while the taxable-person count stayed the adults.
  assert.equal(q.touristTaxOccupantsCount, 4);
  assert.equal(q.touristTaxAdultsCount, 3);
  db.close();
});
