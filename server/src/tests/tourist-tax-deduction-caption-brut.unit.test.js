const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { setDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');
const { testDb, insertRow, settings, property, option } = require('./testDb');

// specs/tourist-tax/tourist-tax-included-services-deduction.md rule 17 — spec review 2026-10-27 (M3). On a
// platform booking whose brut is entered, the base is the brut less the extras and the supplement it
// carries; the fiche's « Base : X − Y de prestations comprises » still printed the TARIFF as X, so
// X − Y was not the base the tax was computed on.

function createDb({ mode = 'percentage_accommodation', includedGuests = 2 } = {}) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, depositPercent: 0, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00', touristTaxPerDayPerPerson: 0,
    touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0, touristTaxFixedAmount: 0,
    basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay', depositEnabled: 1,
    name: 'Aventura lodge', touristTaxMode: mode, touristTaxPercentage: mode === 'per_day_per_person' ? 0 : 5,
    touristTaxDepartmentPercentage: mode === 'per_day_per_person' ? 0 : 10, touristTaxPerDayPerPerson: mode === 'per_day_per_person' ? 1.2 : 0,
    basePriceIncludedGuests: includedGuests, extraGuestPrice: 25, extraGuestPriceUnit: 'per_stay',
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 119.93, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' });
  for (const [id, title, priceType, price] of [[7, 'Ménage', 'per_stay', 30], [8, 'Linge de lit', 'per_person', 7], [9, 'Linge de toilette', 'per_person', 8], [11, 'Panier gourmand', 'per_stay', 45]]) {
    option(db, { id, title, priceType, price });
    insertRow(db, 'property_options', { propertyId: 1, optionId: id });
  }
  for (const optionId of [7, 8, 9]) insertRow(db, 'property_option_defaults', { propertyId: 1, optionId, offered: 1 });
  insertRow(db, 'resources', { id: 20, name: 'Bain nordique', quantity: 1, price: 90, priceType: 'per_stay' });
  insertRow(db, 'platforms', { id: 1, name: 'Booking', collectsTouristTax: 0, touristTaxRemittedByPlatform: 0 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const INCLUSIONS = {
  selectedOptions: [
    { optionId: 7, quantity: 1, offered: 1 },
    { optionId: 8, quantity: 1, offered: 1 },
    { optionId: 9, quantity: 1, offered: 1 },
  ],
  offeredOptionIds: [7, 8, 9],
};

test('a brut booking names the paid base, so X − Y is the base the tax used', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, ...INCLUSIONS, adults: 4, db, platform: 'Booking', platformGrossAmount: 450,
  });
  assert.equal(q.extraGuestInBrutSurcharge, 50, '2 extra × 25 € per stay, inside the brut');
  assert.equal(q.touristTaxIncludedInRateDeduction, 60);
  assert.equal(q.touristTaxBaseAccommodation, 340, '450 − 50 − 60');
  assert.equal(q.touristTaxBaseBeforeDeduction, 400, '450 − 50: the brut, not the 359,79 € tariff');
  assert.equal(
    Math.round((q.touristTaxBaseBeforeDeduction - q.touristTaxIncludedInRateDeduction) * 100) / 100,
    q.touristTaxBaseAccommodation,
  );
  db.close();
});

test('without a brut the caption keeps the tariff', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });
  assert.equal(q.touristTaxBaseBeforeDeduction, 359.79);
  db.close();
});
