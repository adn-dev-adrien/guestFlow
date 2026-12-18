const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property, option } = require('./testDb');

// specs/tourist-tax/tourist-tax-included-services-deduction.md — in percentage mode the tax base is the DRY
// NIGHT: the accommodation charged, minus the reference value of the services sold inside the rate
// (property defaults marked « offerte »). That value is a per-stay forfait computed on the guests
// the rate includes, so it never moves with the size of the party.
//
// Fixture = the Lodge as configured in production: 3 nights at 119,93 € (359,79 €), tourist tax at
// 5 % + 10 % departmental, VAT 10 %, 2 guests included in the rate, and three inclusions —
// Ménage 30 €/séjour, Linge de lit 7 €/pers, Linge de toilette 8 €/pers = 60 € of deduction.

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
  insertRow(db, 'platforms', { id: 1, name: 'Lodgify', collectsTouristTax: 1, touristTaxRemittedByPlatform: 0 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

// The three property defaults, offered — what a new Lodge booking carries.
const INCLUSIONS = {
  selectedOptions: [
    { optionId: 7, quantity: 1, offered: 1 },
    { optionId: 8, quantity: 1, offered: 1 },
    { optionId: 9, quantity: 1, offered: 1 },
  ],
  offeredOptionIds: [7, 8, 9],
};

test('the tax is computed on the dry night — 359,79 € minus the 60 € of inclusions', () => {
  const db = createDb();
  const withoutInclusions = calculateReservationQuote({ ...BASE, db });
  const withInclusions = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });

  assert.equal(withoutInclusions.touristTaxBaseAccommodation, 359.79);
  assert.equal(withoutInclusions.touristTaxTotal, 18);

  assert.equal(withInclusions.touristTaxBaseBeforeDeduction, 359.79);
  assert.equal(withInclusions.touristTaxIncludedInRateDeduction, 60);  // 30 + 7×2 + 8×2
  assert.equal(withInclusions.touristTaxBaseAccommodation, 299.79);
  assert.equal(withInclusions.touristTaxTotal, 15);
  db.close();
});

// Rule 3 — the whole point of the forfait. The former per-person deduction deducted 7 €/pers and 8 €/pers on the
// REAL party, so a family of six declared a smaller base than a couple in the same night.
test('the deduction is a per-stay forfait — identical for 2 and for 6 occupants', () => {
  const db = createDb();
  const couple = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });
  const family = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db, adults: 2, children: 2, teens: 2 });

  assert.equal(family.touristTaxIncludedInRateDeduction, 60);
  assert.equal(family.touristTaxBaseAccommodation, couple.touristTaxBaseAccommodation);
  // The linen lines are still SOLD for six — only the tax reference is capped at the included guests.
  assert.equal(family.optionLines.find((l) => l.optionId === 8).originalTotalPrice, 42);
  db.close();
});

test('a one-off commercial gesture is not an inclusion — offering a non-default option changes nothing', () => {
  const db = createDb();
  const reference = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });
  const withGesture = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [...INCLUSIONS.selectedOptions, { optionId: 11, quantity: 1, offered: 1 }],
    offeredOptionIds: [...INCLUSIONS.offeredOptionIds, 11],
  });

  assert.equal(withGesture.optionLines.find((l) => l.optionId === 11).includedInRate, undefined);
  assert.equal(withGesture.touristTaxIncludedInRateDeduction, 60);
  assert.equal(withGesture.touristTaxTotal, reference.touristTaxTotal);
  db.close();
});

test('a custom option offered is never deducted', () => {
  const db = createDb();
  const reference = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });
  const withCustom = calculateReservationQuote({
    ...BASE, ...INCLUSIONS, db,
    customOptions: [{ description: 'Transfert gare', amount: 80, offered: true }],
  });

  assert.equal(withCustom.touristTaxIncludedInRateDeduction, 60);
  assert.equal(withCustom.touristTaxTotal, reference.touristTaxTotal);
  db.close();
});

test('a paid extra or a resource still moves nothing', () => {
  const db = createDb();
  const reference = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });

  const withPaidOption = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [...INCLUSIONS.selectedOptions, { optionId: 11, quantity: 1 }],
    offeredOptionIds: INCLUSIONS.offeredOptionIds,
  });
  const withResource = calculateReservationQuote({
    ...BASE, ...INCLUSIONS, db, selectedResources: [{ resourceId: 20, quantity: 1 }],
  });

  assert.equal(withPaidOption.touristTaxTotal, reference.touristTaxTotal);
  assert.equal(withResource.touristTaxTotal, reference.touristTaxTotal);
  db.close();
});

// Edge case — a property where every guest is an extra: capping the reference at 0 included guests
// would make a per_person inclusion worth nothing, so the real party is used instead.
test('a property with no included guest values a per-person inclusion on the real party', () => {
  const db = createDb({ includedGuests: 0 });
  const q = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db, adults: 3 });
  assert.equal(q.touristTaxIncludedInRateDeduction, 75);  // 30 + 7×3 + 8×3
  db.close();
});

test('the extra-guest surcharge stays out of the base, deduction or not', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db, adults: 4 });
  assert.equal(q.extraGuestSurcharge, 50);                  // 2 extra guests × 25 €
  assert.equal(q.touristTaxBaseAccommodation, 299.79);      // untouched by the surcharge
  db.close();
});

test('customPrice and the discount drive the accommodation BEFORE the deduction', () => {
  const db = createDb();
  const custom = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db, customPrice: 300 });
  assert.equal(custom.touristTaxBaseBeforeDeduction, 300);
  assert.equal(custom.touristTaxBaseAccommodation, 240);

  const discounted = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db, discountPercent: 10 });
  assert.equal(discounted.touristTaxBaseBeforeDeduction, 323.81);   // 359,79 − 10 %
  assert.equal(discounted.touristTaxBaseAccommodation, 263.81);
  db.close();
});

// Rule 6 — the half of specs/tourist-tax/tourist-tax-base-accommodation-only.md that stays. The brut is a
// payment figure; it never derives the base, with or without inclusions on the booking.
// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 2 repeals the decoupling, but rule 5
// keeps this deduction: on a platform booking the inclusions come out of the BRUT, not out of the
// tariff. The office asked for the accommodation « hors options et ménage », whoever cashed it.
test('the inclusions are deducted from the platform brut too', () => {
  const db = createDb();
  const direct = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });
  const withBrut = calculateReservationQuote({
    ...BASE, ...INCLUSIONS, db, platform: 'Lodgify', platformGrossAmount: 450,
  });

  // The brut is what the guest paid; 60 € of it bought the cleaning and the linen sold inside the
  // rate, so the dry night is 390 € — where a direct booking at the same tariff declares 299,79 €.
  assert.equal(direct.touristTaxBaseAccommodation, 299.79);
  assert.equal(withBrut.touristTaxBaseAccommodation, 390);
  assert.ok(withBrut.touristTaxTotal > direct.touristTaxTotal);
  // Amended 2026-11-26 (specs/platforms/platform-host-statement-and-commission-vat.md rule 1): the brut is the host amount, the reversed tax rides on top of it.
  assert.equal(withBrut.totalStayPrice, 450 + withBrut.touristTaxTotal);
  db.close();
});

test('flat per-adult-per-night mode ignores the inclusions entirely', () => {
  const db = createDb({ mode: 'per_day_per_person' });
  const q = calculateReservationQuote({ ...BASE, ...INCLUSIONS, db });
  assert.equal(q.touristTaxTotal, 7.2);   // 1,20 € × 2 adultes × 3 nuits
  db.close();
});

test('a past stay keeps its frozen amount — the deduction does not re-price it', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, ...INCLUSIONS, db,
    freezeTouristTax: true, frozenTouristTaxTotal: 18, frozenTouristTaxRate: 3,
  });
  assert.equal(q.touristTaxTotal, 18);
  assert.equal(q.touristTaxRate, 3);
  db.close();
});
