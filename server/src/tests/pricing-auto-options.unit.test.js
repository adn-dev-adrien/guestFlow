const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('./testDb');

const pricingUtils = require('../domains/pricing/utils/pricing');

const {
  computeTouristTaxBreakdown,
  normalizeOptionProgressiveTiers,
  calculateProgressiveParticipantOptionTotal,
  calculateReservationQuote,
} = pricingUtils.__test;

function createPricingTestDb() {
  const db = testDb();


  // Global VAT now drives the engine — single-rate model (specs/accounting/single-vat-rate.md). These tests
  // predate the collapse and assume 20% everywhere, so seed the single global rate to 20 to keep
  // their (VAT-derived) expectations valid.
  insertRow(db, 'app_settings', { id: 1, vatRate: 20 });

  insertRow(db, 'properties', { id: 1, name: 'Maison test', depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00', touristTaxPerDayPerPerson: 0, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0, touristTaxFixedAmount: 0, basePriceIncludedGuests: 0, extraGuestPrice: 0 });

  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, label: 'Standard', pricePerNight: 120, pricingMode: 'fixed', progressiveTiers: '[]', dateRanges: '[]', color: '#1976d2', startDate: null, endDate: null, minNights: 1 });

  return db;
}

test('computeTouristTaxBreakdown percentage mode uses average HT per night divided by total occupants and taxes only adults', () => {
  const result = computeTouristTaxBreakdown({
    touristTaxMode: 'percentage_accommodation',
    touristTaxPercentage: 5,
    touristTaxDepartmentPercentage: 10,
    nights: 3,
    adults: 5,
    occupants: 10,
    accommodationAmountTtc: 360,
    accommodationVatRate: 20,
  });

  assert.equal(result.touristTaxPricePerNightHt, 100);
  assert.equal(result.touristTaxPerOccupantNightPriceHt, 10);
  assert.equal(result.touristTaxUnitAmount, 0.55);
  assert.equal(result.touristTaxTotal, 8.25);
});

test('calculateReservationQuote excludes extra-guest surcharge from percentage tourist-tax base', () => {
  const db = createPricingTestDb();
  db.prepare(`
    UPDATE properties
    SET touristTaxMode = 'percentage_accommodation',
        touristTaxPercentage = 5,
        touristTaxDepartmentPercentage = 10,
        basePriceIncludedGuests = 2,
        extraGuestPrice = 15
    WHERE id = 1
  `).run();
  // The accommodation VAT rate (20% here) is in app_settings — already seeded by createPricingTestDb.

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-13',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 1,
    teens: 1,
    babies: 1,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.baseAccommodationPrice, 360);
  assert.equal(quote.extraGuestSurcharge, 30);
  assert.equal(quote.totalPrice, 360);
  assert.equal(quote.baseAccommodationAdjustedPrice, 360);
  assert.equal(quote.touristTaxPricePerNightHt, 100);
  // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 8 — the baby is NOT an occupant for the
  // divisor: 2 adults + 1 child + 1 teen = 4, where this used to count 5 and bill 6,60 €.
  assert.equal(quote.touristTaxPerOccupantNightPriceHt, 25);
  assert.equal(quote.touristTaxAdultsCount, 2);
  assert.equal(quote.touristTaxOccupantsCount, 4);
  assert.equal(quote.touristTaxUnitAmount, 1.38);
  assert.equal(quote.touristTaxTotal, 8.28);

  db.close();
});

test('calculateReservationQuote includes extra-guest surcharge when custom price is set', () => {
  const db = createPricingTestDb();
  db.prepare(`
    UPDATE properties
    SET basePriceIncludedGuests = 2,
        extraGuestPrice = 15,
        touristTaxPerDayPerPerson = 0,
        touristTaxMode = 'per_day_per_person'
    WHERE id = 1
  `).run();

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-13',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 1,
    teens: 1,
    babies: 0,
    platform: 'direct',
    discountPercent: 0,
    customPrice: 300,
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.extraGuestSurchargeOriginal, 30);
  assert.equal(quote.extraGuestSurcharge, 30);
  assert.equal(quote.baseAccommodationAdjustedPrice, 300);
  assert.equal(quote.finalPrice, 330);
  assert.equal(quote.totalStayPrice, 330);

  db.close();
});

test('calculateReservationQuote keeps tourist tax for direct platform', () => {
  const db = createPricingTestDb();
  db.prepare("UPDATE properties SET touristTaxPerDayPerPerson = 2, touristTaxMode = 'per_day_per_person' WHERE id = 1").run();

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-13',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    babies: 0,
    platform: 'direct',
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.touristTaxTotal, 12);
  assert.equal(quote.totalStayPrice, 372);

  db.close();
});

test('calculateReservationQuote offers tourist tax for non-direct platform', () => {
  const db = createPricingTestDb();
  db.prepare("UPDATE properties SET touristTaxPerDayPerPerson = 2, touristTaxMode = 'per_day_per_person' WHERE id = 1").run();

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-13',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    babies: 0,
    platform: 'airbnb',
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.touristTaxTotal, 0);
  assert.equal(quote.totalStayPrice, 360);

  db.close();
});

test('computeTouristTaxBreakdown percentage_and_fixed stacks municipal, departmental and fixed parts', () => {
  const result = computeTouristTaxBreakdown({
    touristTaxMode: 'percentage_and_fixed',
    touristTaxPercentage: 5,
    touristTaxDepartmentPercentage: 10,
    touristTaxFixedAmount: 0.2,
    nights: 2,
    adults: 2,
    occupants: 4,
    accommodationAmountTtc: 240,
    accommodationVatRate: 20,
  });

  // 240 TTC / 2 nights = 120 TTC/night => 100 HT/night
  // 100 / 4 occupants = 25
  // municipal = 1.25 ; departmental = 0.13 ; + fixed 0.20 => 1.58 / adult / night
  // total = 1.58 * 2 nights * 2 adults = 6.32
  assert.equal(result.touristTaxUnitAmount, 1.58);
  assert.equal(result.touristTaxTotal, 6.32);
});

test('normalizeOptionProgressiveTiers sanitizes and sorts tiers', () => {
  const tiers = normalizeOptionProgressiveTiers([
    { participantNumber: 3, unitPrice: 10 },
    { participantNumber: 1, unitPrice: 20 },
    { participantNumber: 2, unitPrice: 15 },
    { participantNumber: 2, unitPrice: 12 },
  ]);

  assert.deepEqual(tiers, [
    { participantNumber: 1, unitPrice: 20 },
    { participantNumber: 2, unitPrice: 12 },
    { participantNumber: 3, unitPrice: 10 },
  ]);
});

test('calculateProgressiveParticipantOptionTotal applies last tier as fallback for extra participants', () => {
  const result = calculateProgressiveParticipantOptionTotal(
    5,
    [
      { participantNumber: 1, unitPrice: 20 },
      { participantNumber: 2, unitPrice: 15 },
      { participantNumber: 3, unitPrice: 10 },
      { participantNumber: 4, unitPrice: 5 },
    ],
    20
  );

  assert.equal(result.billedUnits, 5);
  assert.equal(result.totalPrice, 55);
  assert.equal(result.lastUnitPrice, 5);
});

test('calculateReservationQuote supports progressive participant options', () => {
  const db = createPricingTestDb();
  insertRow(db, 'options', { id: 30, title: 'Activite famille', priceType: 'per_participant_progressive', price: 20, optionProgressiveTiers: JSON.stringify([
    { participantNumber: 1, unitPrice: 20 },
    { participantNumber: 2, unitPrice: 20 },
    { participantNumber: 3, unitPrice: 5 },
  ]) });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 30 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [{ optionId: 30, quantity: 4 }],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  // 20 + 20 + 5 + 5
  assert.equal(quote.optionLines.length, 1);
  assert.equal(quote.optionLines[0].optionId, 30);
  assert.equal(quote.optionLines[0].billedUnits, 4);
  assert.equal(quote.optionLines[0].originalTotalPrice, 50);
  assert.equal(quote.optionLines[0].totalPrice, 50);
  assert.equal(quote.optionsTotal, 50);

  db.close();
});

test('calculateReservationQuote auto-adds proportional early check-in option with extra hours', () => {
  const db = createPricingTestDb();
  insertRow(db, 'options', { id: 10, title: 'Arrivee anticipee', priceType: 'per_stay', price: 0, autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '10:00' });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '13:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.optionLines.length, 1);
  assert.equal(quote.optionLines[0].optionId, 10);
  assert.equal(quote.optionLines[0].autoExtraHours, 2);
  assert.equal(quote.optionLines[0].autoFullNightApplied, false);
  assert.equal(quote.optionLines[0].totalPrice, 48);
  assert.equal(quote.optionsTotal, 48);

  db.close();
});

test('calculateReservationQuote reprices a proportional early check-in when the time changes on a LOCKED reservation', () => {
  // Regression (specs/pricing/timed-options-proportional-pricing.md §3 rule 6): on an already-saved
  // reservation the option carries a locked snapshot. Changing the arrival time MUST reprice the
  // auto-timed option — it used to stay frozen at the locked amount (the bug Adrien reported:
  // arrival moved 10:00 → 11:30 but the early-check-in price never changed).
  const db = createPricingTestDb();
  insertRow(db, 'options', { id: 10, title: 'Arrivee anticipee', priceType: 'per_stay', price: 0, autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '10:00' });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });

  const base = {
    db, propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12', checkOutTime: '10:00',
    adults: 2, children: 0, teens: 0, discountPercent: 0, customPrice: '',
    selectedOptions: [], selectedResources: [], depositPaid: false, balancePaid: false,
  };

  // 1) The reservation was saved with an early arrival at 13:00 → this is the locked price.
  const atSave = calculateReservationQuote({ ...base, checkInTime: '13:00' });
  const savedLine = atSave.optionLines.find((l) => l.optionId === 10);
  assert.ok(savedLine, 'early check-in line present at save time');

  // 2) Reference: what the engine SHOULD compute for a 11:30 arrival (no lock).
  const freshAt1130 = calculateReservationQuote({ ...base, checkInTime: '11:30' });
  const expectedLine = freshAt1130.optionLines.find((l) => l.optionId === 10);
  assert.ok(expectedLine.totalPrice > savedLine.totalPrice, 'an earlier arrival costs more (sanity)');

  // 3) Re-quote at 11:30 WITH the locked snapshot from the 13:00 save.
  const reQuoted = calculateReservationQuote({
    ...base,
    checkInTime: '11:30',
    lockedOptionLines: [{
      optionId: 10,
      billedUnits: savedLine.billedUnits,
      unitPrice: savedLine.unitPrice,
      totalPrice: savedLine.totalPrice,
    }],
  });
  const lockedThenReQuoted = reQuoted.optionLines.find((l) => l.optionId === 10);
  assert.equal(lockedThenReQuoted.totalPrice, expectedLine.totalPrice,
    'the locked option reprices to the new arrival time (not frozen at the saved amount)');
  assert.notEqual(lockedThenReQuoted.totalPrice, savedLine.totalPrice,
    'the price actually moved away from the locked snapshot value');

  db.close();
});

test('calculateReservationQuote reprices an OFFERED early check-in (originalTotalPrice) when the time changes on a LOCKED reservation', () => {
  // Adrien's exact case: the early arrival was OFFERED (one full night offered). Changing the time
  // must update the underlying real price (originalTotalPrice) even though the billed total stays 0.
  const db = createPricingTestDb();
  insertRow(db, 'options', { id: 10, title: 'Arrivee anticipee', priceType: 'per_stay', price: 0, autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '10:00' });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });

  const base = {
    db, propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12', checkOutTime: '10:00',
    adults: 2, children: 0, teens: 0, discountPercent: 0, customPrice: '',
    selectedOptions: [], selectedResources: [], offeredOptionIds: [10],
    depositPaid: false, balancePaid: false,
  };

  const atSave = calculateReservationQuote({ ...base, checkInTime: '13:00' });
  const savedLine = atSave.optionLines.find((l) => l.optionId === 10);
  assert.equal(savedLine.totalPrice, 0, 'offered → billed total 0');
  assert.ok(savedLine.originalTotalPrice > 0, 'offered keeps the real price in originalTotalPrice');

  const freshAt1130 = calculateReservationQuote({ ...base, checkInTime: '11:30' });
  const expectedLine = freshAt1130.optionLines.find((l) => l.optionId === 10);

  const reQuoted = calculateReservationQuote({
    ...base,
    checkInTime: '11:30',
    lockedOptionLines: [{
      optionId: 10,
      billedUnits: savedLine.billedUnits,
      unitPrice: savedLine.unitPrice,
      totalPrice: savedLine.originalTotalPrice,
    }],
  });
  const reLine = reQuoted.optionLines.find((l) => l.optionId === 10);
  assert.equal(reLine.totalPrice, 0, 'still offered → billed total stays 0');
  assert.equal(reLine.originalTotalPrice, expectedLine.originalTotalPrice,
    'the offered option real value reprices to the new arrival time');
  assert.notEqual(reLine.originalTotalPrice, savedLine.originalTotalPrice,
    'the underlying real price actually moved');

  db.close();
});

test('calculateReservationQuote does not add timed options when reservation uses default hours', () => {
  const db = createPricingTestDb();
  insertRow(db, 'options', { id: 10, title: 'Arrivee anticipee', priceType: 'per_stay', price: 0, autoOptionType: 'early_check_in', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '10:00' });
  insertRow(db, 'options', { id: 11, title: 'Depart tardif', priceType: 'per_stay', price: 0, autoOptionType: 'late_check_out', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '17:00' });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 11 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.optionLines.length, 0);
  assert.equal(quote.optionsTotal, 0);

  db.close();
});

test('calculateReservationQuote late check-out uses progressive extra-night price as next-night reference', () => {
  const db = createPricingTestDb();
  db.prepare(`
    UPDATE pricing_rules
    SET pricingMode = 'progressive', progressiveTiers = '[]'
    WHERE id = 1
  `).run();
  insertRow(db, 'options', { id: 12, title: 'Depart tardif', priceType: 'per_stay', price: 0, autoOptionType: 'late_check_out', autoEnabled: 1, autoPricingMode: 'proportional', autoFullNightThreshold: '17:00' });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 12 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '12:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [],
    depositPaid: false,
    balancePaid: false,
  });

  // Progressive stay for 2 nights => extra night (n+1 = 3rd night) is 48.
  // Late checkout at 12:00 is 2h over default 10:00 with a 7h proportional window (10->17).
  // 48 * (2 / 7) = 13.71
  assert.equal(quote.optionLines.length, 1);
  assert.equal(quote.optionLines[0].optionId, 12);
  assert.equal(quote.optionLines[0].totalPrice, 13.71);
  assert.equal(quote.optionsTotal, 13.71);

  db.close();
});

test('calculateReservationQuote prices a per_hour resource by the hour and applies free minutes', () => {
  const db = createPricingTestDb();
  insertRow(db, 'resources', { id: 20, name: 'Bain nordique', quantity: 1, price: 50, priceType: 'per_hour', isComplex: 1 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 20, price: 50, freeMinutes: 60 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [{ resourceId: 20, quantity: 2, unitPrice: 50 }],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.resourceLines.length, 1);
  assert.equal(quote.resourceLines[0].resourceId, 20);
  assert.equal(quote.resourceLines[0].billedUnits, 1);
  assert.equal(quote.resourceLines[0].totalPrice, 50);
  assert.equal(quote.resourcesTotal, 50);
  assert.equal(quote.finalPrice, 290);

  db.close();
});

test('calculateReservationQuote keeps an offered per_hour resource at zero while preserving its original price', () => {
  const db = createPricingTestDb();
  insertRow(db, 'resources', { id: 21, name: 'Bain nordique offert', quantity: 1, price: 50, priceType: 'per_hour', isComplex: 1 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 21, price: 50, freeMinutes: 60 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [{ resourceId: 21, quantity: 2, unitPrice: 50, offered: true }],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.resourceLines.length, 1);
  assert.equal(quote.resourceLines[0].resourceId, 21);
  assert.equal(quote.resourceLines[0].offered, true);
  assert.equal(quote.resourceLines[0].originalTotalPrice, 50);
  assert.equal(quote.resourceLines[0].totalPrice, 0);
  assert.equal(quote.resourcesTotal, 0);
  assert.equal(quote.finalPrice, 240);

  db.close();
});

test('calculateReservationQuote lets a previously offered per_hour resource be unoffered and reapplies free first hour', () => {
  const db = createPricingTestDb();
  insertRow(db, 'resources', { id: 22, name: 'Bain nordique toggle', quantity: 1, price: 50, priceType: 'per_hour', isComplex: 1 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 22, price: 50, freeMinutes: 60 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [{ resourceId: 22, quantity: 2, unitPrice: 50, offered: false }],
    lockedResourceLines: [{
      resourceId: 22,
      quantity: 2,
      unitPrice: 50,
      billedUnits: 2,
      priceType: 'per_hour',
      totalPrice: 0,
      offered: true,
    }],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.resourceLines.length, 1);
  assert.equal(quote.resourceLines[0].resourceId, 22);
  assert.equal(quote.resourceLines[0].offered, false);
  assert.equal(quote.resourceLines[0].billedUnits, 1);
  assert.equal(quote.resourceLines[0].totalPrice, 50);
  assert.equal(quote.resourcesTotal, 50);

  db.close();
});

test('calculateReservationQuote keeps an offered per_hour resource original total aligned with free first hour when locked snapshot was zeroed', () => {
  const db = createPricingTestDb();
  insertRow(db, 'resources', { id: 23, name: 'Bain nordique locked offered', quantity: 1, price: 50, priceType: 'per_hour', isComplex: 1 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 23, price: 50, freeMinutes: 60 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [{ resourceId: 23, quantity: 2, unitPrice: 50, offered: true }],
    lockedResourceLines: [{
      resourceId: 23,
      quantity: 2,
      unitPrice: 50,
      billedUnits: 2,
      priceType: 'per_hour',
      totalPrice: 0,
      offered: true,
    }],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.resourceLines.length, 1);
  assert.equal(quote.resourceLines[0].resourceId, 23);
  assert.equal(quote.resourceLines[0].offered, true);
  assert.equal(quote.resourceLines[0].billedUnits, 1);
  assert.equal(quote.resourceLines[0].originalTotalPrice, 50);
  assert.equal(quote.resourceLines[0].totalPrice, 0);

  db.close();
});

// specs/plugins/plugins-phase-3c-hourly-resources.md rule 4 — slot settings or a free hour left on another price
// type no longer turn it into an hourly line: it keeps its multiplier.
test('calculateReservationQuote prices a slotted per_person_per_night resource by its type, free minutes ignored', () => {
  const db = createPricingTestDb();
  insertRow(db, 'resources', { id: 26, name: 'Bain nordique complex multiplier guard', quantity: 1, price: 30, priceType: 'per_person_per_night', isComplex: 1 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 26, price: 30, freeMinutes: 60 });

  const quote = calculateReservationQuote({
    db,
    propertyId: 1,
    startDate: '2026-07-10',
    endDate: '2026-07-12',
    checkInTime: '15:00',
    checkOutTime: '10:00',
    adults: 2,
    children: 0,
    teens: 0,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [],
    selectedResources: [{ resourceId: 26, quantity: 2, unitPrice: 30, offered: true }],
    depositPaid: false,
    balancePaid: false,
  });

  assert.equal(quote.resourceLines.length, 1);
  assert.equal(quote.resourceLines[0].billedUnits, 8); // 2 × 2 persons × 2 nights
  assert.equal(quote.resourceLines[0].originalTotalPrice, 240);
  assert.equal(quote.resourceLines[0].totalPrice, 0);

  db.close();
});