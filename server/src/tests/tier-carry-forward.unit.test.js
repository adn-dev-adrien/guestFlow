const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { normalizeProgressiveTiers } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow, settings, property } = require('./testDb');

// specs/pricing/tariff-recipes.md §3.6 rule 39 — beyond the last configured tier, that tier's price
// repeats for every further night. A season with NO configured tier keeps the legacy weekly model.

function createDb({ tiers }) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Lodge', depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00',
    touristTaxPerDayPerPerson: 0, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0,
    touristTaxFixedAmount: 0, basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay', depositEnabled: 1,
  });
  insertRow(db, 'pricing_rules', {
    id: 1, propertyId: 1, label: 'Basse saison', pricePerNight: 179, pricingMode: 'progressive', progressiveTiers: JSON.stringify(tiers),
    dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]',
  });
  return db;
}

const BASE = {
  propertyId: 1, checkInTime: '16:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

test('a single night-2 tier declares the whole curve: 28-night LOW stay totals 3562.10', () => {
  const db = createDb({ tiers: [{ nightNumber: 2, extraNightPrice: 125.30 }] });
  const q = calculateReservationQuote({ ...BASE, db, startDate: '2026-04-01', endDate: '2026-04-29' });
  // 179 + 27 × 125.30 = 3562.10 — not the legacy weekly model.
  assert.equal(q.finalPrice, 3562.10);
  assert.equal(q.nightlyBreakdown[1].price, 125.30);
  assert.equal(q.nightlyBreakdown[27].price, 125.30);
  db.close();
});

test('carry-forward starts after the LAST provided tier, not after a gap', () => {
  // Tiers provided for nights 2 and 5; nights 3-4 keep the legacy defaults, nights 6+ carry night 5.
  const normalized = normalizeProgressiveTiers(100, [
    { nightNumber: 2, extraNightPrice: 90 },
    { nightNumber: 5, extraNightPrice: 50 },
  ], 10);
  const byNight = new Map(normalized.map((t) => [t.nightNumber, t.extraNightPrice]));
  assert.equal(byNight.get(2), 90);
  assert.equal(byNight.get(5), 50);
  assert.equal(byNight.get(6), 50);  // carried
  assert.equal(byNight.get(10), 50); // still carried
  // Night 3 keeps the legacy default (weekly model), NOT the carried price.
  assert.notEqual(byNight.get(3), 50);
});

test('no provided tier → legacy weekly model untouched at any length', () => {
  const db = createDb({ tiers: [] });
  const q = calculateReservationQuote({ ...BASE, db, startDate: '2026-04-01', endDate: '2026-04-21' });
  // Weekly model with base 179: weekPrice 716; 20 nights → round(20 × 716 / 7) = 2046.
  assert.equal(q.finalPrice, 2046);
  db.close();
});
