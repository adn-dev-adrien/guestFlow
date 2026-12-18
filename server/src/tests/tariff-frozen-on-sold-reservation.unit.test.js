const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property, option } = require('./testDb');

// specs/pricing/tariff-recipes.md §3.2 rule 12bis — A RESERVATION IS PRICED BY THE TARIFF IT WAS SOLD
// UNDER. Changing a recipe must never re-price what is already in the database, even when the
// reservation is opened and saved again.
//
// The nights and the option lines were already frozen (per date, per line). The property-level
// tariff was NOT: the extra-guest supplement and the included units were recomputed from the live
// recipe on every save, so applying the 15/8 tiers silently re-priced every reservation sold at
// 27 €. `lockedTariff` is that missing half.

function createDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Aventura Lodge', depositPercent: 0, balanceDaysBefore: 7, defaultCheckIn: '16:00', defaultCheckOut: '10:00',
    touristTaxPerDayPerPerson: 0, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0,
    touristTaxFixedAmount: 0, basePriceIncludedGuests: 2, extraGuestPrice: 27, extraGuestPriceUnit: 'per_night', depositEnabled: 1,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 200, dateRanges: '[{"startDate":"2026-01-01","endDate":"2027-12-31"}]' });
  option(db, { id: 6, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 10 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 6 });
  insertRow(db, 'property_option_prices', { propertyId: 1, optionId: 6, price: 10, freeUnits: 2 });
  return db;
}

const BASE = {
  propertyId: 1, checkInTime: '16:00', checkOutTime: '10:00', children: 0, teens: 0, babies: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', platform: 'direct',
  startDate: '2026-09-10', endDate: '2026-09-12', adults: 5,
};

// Move the tariff underneath a sold reservation, exactly as applying a new recipe would.
function moveTariffTo15And8(db) {
  db.prepare("UPDATE pricing_rules SET extraGuestTiers = ? WHERE propertyId = 1")
    .run(JSON.stringify([{ fromNight: 1, price: 15 }, { fromNight: 2, price: 8 }]));
  db.prepare('UPDATE properties SET extraGuestPrice = 15 WHERE id = 1').run();
  db.prepare('UPDATE property_option_prices SET freeUnits = 4 WHERE propertyId = 1 AND optionId = 6').run();
}

test('the quote hands back the tariff context it used, ready to be stored', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...BASE, db, selectedOptions: [{ optionId: 6, quantity: 1 }] });
  assert.deepEqual(sold.tariffSnapshot, {
    includedGuests: 2,
    extraGuestPrice: 27,
    extraGuestPriceUnit: 'per_night',
    extraGuestTiers: [],
    // Rule 58 — the season each night was sold under, for the per-night supplement.
    extraGuestNights: {
      '2026-09-10': { base: 200, unit: 27 },
      '2026-09-11': { base: 200, unit: 27 },
    },
    // Rule 66 — consumed by the stored lines, and granted (kept over every later save).
    freeUnitsByOption: { 6: 2 },
    grantedFreeUnitsByOption: { 6: 2 },
  });
  db.close();
});

test('editing a sold reservation replays its supplement, not the new recipe', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...BASE, db, selectedOptions: [] });
  assert.equal(sold.extraGuestSurcharge, 162, '3 extra × 27 € × 2 nuits, the tariff it was sold at');

  moveTariffTo15And8(db);

  // Same reservation re-quoted WITHOUT its snapshot — what used to happen on every save.
  const unprotected = calculateReservationQuote({ ...BASE, db, selectedOptions: [] });
  assert.equal(unprotected.extraGuestSurcharge, 69, '3 × (15 + 8) — the new recipe leaking in');

  // …and WITH it.
  const replayed = calculateReservationQuote({
    ...BASE, db, selectedOptions: [], lockedTariff: sold.tariffSnapshot,
  });
  assert.equal(replayed.extraGuestSurcharge, 162, 'the sold tariff wins');
  db.close();
});

test('the replay follows a guest-count change — it freezes the RULE, not the amount', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...BASE, db, selectedOptions: [] });
  moveTariffTo15And8(db);

  // The operator adds a guest during the edit: the supplement must recompute, at the OLD rate.
  const withOneMore = calculateReservationQuote({
    ...BASE, db, adults: 6, selectedOptions: [], lockedTariff: sold.tariffSnapshot,
  });
  assert.equal(withOneMore.extraGuestSurcharge, 216, '4 extra × 27 € × 2 nuits');
  db.close();
});

test('included units are replayed too — a widened pack never reaches an old booking', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...BASE, db, selectedOptions: [{ optionId: 6, quantity: 1 }] });
  const soldLine = sold.optionLines.find((l) => l.optionId === 6);
  assert.equal(soldLine.freeUnits, 2);
  assert.equal(soldLine.totalPrice, 80, '10 units, 2 covered, 8 billed at 10 €');

  moveTariffTo15And8(db); // the pack grows to 4 free units

  const replayed = calculateReservationQuote({
    ...BASE, db, selectedOptions: [{ optionId: 6, quantity: 1 }], lockedTariff: sold.tariffSnapshot,
  });
  const line = replayed.optionLines.find((l) => l.optionId === 6);
  assert.equal(line.freeUnits, 2, 'still the two it was granted');
  assert.equal(line.totalPrice, 80);
  db.close();
});

test('a NEW reservation gets the new tariff — the freeze protects the past, it does not stop the future', () => {
  const db = createDb();
  moveTariffTo15And8(db);
  const fresh = calculateReservationQuote({ ...BASE, db, selectedOptions: [{ optionId: 6, quantity: 1 }] });
  assert.equal(fresh.extraGuestSurcharge, 69);
  assert.equal(fresh.optionLines.find((l) => l.optionId === 6).freeUnits, 4);
  db.close();
});

test('no snapshot (a reservation predating the column) keeps the live behaviour', () => {
  const db = createDb();
  moveTariffTo15And8(db);
  const q = calculateReservationQuote({ ...BASE, db, selectedOptions: [], lockedTariff: null });
  assert.equal(q.extraGuestSurcharge, 69, 'no past tariff was ever recorded — inventing one would be worse');
  db.close();
});

test('the included-guest threshold is frozen as well', () => {
  const db = createDb();
  const sold = calculateReservationQuote({ ...BASE, db, selectedOptions: [] });
  db.prepare('UPDATE properties SET basePriceIncludedGuests = 4 WHERE id = 1').run();
  const replayed = calculateReservationQuote({ ...BASE, db, selectedOptions: [], lockedTariff: sold.tariffSnapshot });
  assert.equal(replayed.extraGuestCount, 3, 'still 5 guests above the 2 it was sold with');
  db.close();
});
