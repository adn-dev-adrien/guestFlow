const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, settings, property, option } = require('./testDb');

// specs/tourist-tax/tourist-tax-base-accommodation-only.md — in percentage mode the tax base is the
// ACCOMMODATION CHARGED. Extras, their Complément routing and the platform brut are all inert; only
// the tariff nights, the discount and the manual « Prix hébergement ajusté » move it — plus, since
// specs/tourist-tax/tourist-tax-included-services-deduction.md, the services included in that rate, which are
// deducted from it (they are sold inside the night, so they are not the dry night).

function createDb({ mode = 'percentage_accommodation', defaultOffered = true, optionPrice = 34.09 } = {}) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, depositPercent: 0, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00', touristTaxPerDayPerPerson: 0,
    touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0, touristTaxFixedAmount: 0,
    basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay', depositEnabled: 1,
    name: 'Lodge', touristTaxMode: mode, touristTaxPercentage: mode === 'per_day_per_person' ? 0 : 5, touristTaxPerDayPerPerson: mode === 'per_day_per_person' ? 1.5 : 0,
  });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' });
  option(db, { id: 10, title: 'Ménage et linge', priceType: 'per_stay', price: optionPrice });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 10, offered: defaultOffered ? 1 : 0 });
  insertRow(db, 'resources', { id: 20, name: 'Plancha', quantity: 1, price: 25, priceType: 'per_stay' });
  // « Reversed » platform (collects from the guest, we remit): the tax stays visible and charged, so
  // a platform quote can be compared amount-for-amount with a direct one.
  insertRow(db, 'platforms', { id: 1, name: 'Lodgify', collectsTouristTax: 1, touristTaxRemittedByPlatform: 0 });
  return db;
}

// 2 nights × 100 €, 2 adults → the accommodation charged is 200 €, whatever is sold alongside it.
const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-03',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const INCLUDED_IN_RATE = { selectedOptions: [{ optionId: 10, quantity: 1, offered: 1 }], offeredOptionIds: [10] };

test('the base is the accommodation charged — 200 €, not the total', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db });
  assert.equal(q.touristTaxBaseAccommodation, 200);
  assert.ok(q.touristTaxTotal > 0);
  db.close();
});

// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 6 — every other extra stays inert: it
// never enters the base, it only ever leaves it through rule 2, and only for what was billed.
test('no BILLED extra moves the tax — paid, custom, resource, routed to Complément or not', () => {
  const db = createDb();
  const reference = calculateReservationQuote({ ...BASE, db });

  const variants = {
    'paid option': { selectedOptions: [{ optionId: 10, quantity: 1 }] },
    'paid option in Complément': { selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 1 }] },
    'custom option': { customOptions: [{ title: 'Panier', price: 40, priceType: 'per_stay', quantity: 1 }] },
    'resource': { selectedResources: [{ resourceId: 20, quantity: 1 }] },
    'resource in Complément': { selectedResources: [{ resourceId: 20, quantity: 1, inComplement: 1 }] },
  };

  for (const [label, extra] of Object.entries(variants)) {
    const q = calculateReservationQuote({ ...BASE, ...extra, db });
    assert.equal(q.touristTaxBaseAccommodation, 200, `base moved with ${label}`);
    assert.equal(q.touristTaxTotal, reference.touristTaxTotal, `tax moved with ${label}`);
  }
  db.close();
});

// specs/tourist-tax/tourist-tax-included-services-deduction.md rule 7 — the Complément routing is not a price
// lever: an included service leaves the base by the same amount wherever it is collected.
test('an included service leaves the base, and its Complément routing changes nothing', () => {
  const db = createDb();
  const inPreArrival = calculateReservationQuote({ ...BASE, ...INCLUDED_IN_RATE, db });
  const inComplement = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [{ optionId: 10, quantity: 1, offered: 1, inComplement: 1 }], offeredOptionIds: [10],
  });

  assert.equal(inPreArrival.touristTaxBaseAccommodation, 165.91); // 200 − 34,09
  assert.equal(inComplement.touristTaxBaseAccommodation, 165.91);
  assert.equal(inComplement.touristTaxTotal, inPreArrival.touristTaxTotal);
  db.close();
});

test('an includedInRate line is tagged « Comprise », billed 0 €, and deducted from the base', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, ...INCLUDED_IN_RATE, db });
  assert.equal(q.optionLines[0].includedInRate, true);
  assert.equal(q.optionLines[0].totalPrice, 0);
  assert.equal(q.touristTaxBaseBeforeDeduction, 200);
  assert.equal(q.touristTaxIncludedInRateDeduction, 34.09);
  assert.equal(q.touristTaxBaseAccommodation, 165.91);
  db.close();
});

test('an included value larger than the accommodation floors the base at 0', () => {
  const db = createDb({ optionPrice: 500 });
  const q = calculateReservationQuote({ ...BASE, ...INCLUDED_IN_RATE, db });
  assert.equal(q.touristTaxBaseAccommodation, 0);
  assert.equal(q.touristTaxTotal, 0);
  db.close();
});

// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 1-2 — the base is the accommodation the
// guest actually paid, and where that figure lives depends on who took the money.
test('the platform brut derives the base again, net of the extras billed through it', () => {
  const db = createDb();
  const direct = calculateReservationQuote({ ...BASE, db });
  const platformNoBrut = calculateReservationQuote({ ...BASE, db, platform: 'Lodgify' });
  const platformWithBrut = calculateReservationQuote({ ...BASE, db, platform: 'Lodgify', platformGrossAmount: 450 });
  const platformBrutAndExtra = calculateReservationQuote({
    ...BASE, db, platform: 'Lodgify', platformGrossAmount: 450,
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 0 }],
  });
  const platformBrutAndComplementExtra = calculateReservationQuote({
    ...BASE, db, platform: 'Lodgify', platformGrossAmount: 450,
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 1 }],
  });

  // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 3 — no brut, no change: the tariff is
  // what the guest paid us.
  assert.equal(platformNoBrut.touristTaxBaseAccommodation, 200);
  assert.equal(platformNoBrut.touristTaxTotal, direct.touristTaxTotal);

  // Rule 2 — with a brut, the brut IS what the guest paid, so it is the base. This repeals the
  // decoupling of PR #470: declaring on the tariff declared on money nobody ever paid.
  assert.equal(platformWithBrut.touristTaxBaseAccommodation, 450);

  // An extra billed THROUGH the platform is inside the brut, so it comes out of the base…
  assert.equal(platformBrutAndExtra.optionLines.find((l) => Number(l.optionId) === 10).totalPrice, 34.09);
  assert.equal(platformBrutAndExtra.touristTaxBaseAccommodation, 415.91); // 450 − 34,09
  // …but one routed to « Complément » is collected by us at arrival and was never in the brut:
  // subtracting it would deduct it twice.
  assert.equal(platformBrutAndComplementExtra.touristTaxBaseAccommodation, 450);

  // The brut still pins the money: it holds the whole stay, the reversed tax on top of it. Amended 2026-11-26
  // (specs/platforms/platform-host-statement-and-commission-vat.md rules 1, 7): the brut is the host amount, tax out of it.
  assert.equal(platformWithBrut.totalStayPrice, 450 + platformWithBrut.touristTaxTotal);
  db.close();
});

// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 4 — the extra-guest surcharge is NOT part
// of the base. On the tariff branch it simply is not added; inside a brut the guest HAS paid it, so it
// has to be subtracted. Operator decision of 2026-09-01, and the heaviest one in the spec: it declares
// less than the guest paid to sleep, so it gets a test of its own rather than riding on another.
test('the extra-guest surcharge is subtracted from the brut', () => {
  const db = createDb();
  db.prepare("UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 15, extraGuestPriceUnit = 'per_night' WHERE id = 1").run();
  const partyOfThree = { ...BASE, db, adults: 3 };

  const withoutBrut = calculateReservationQuote(partyOfThree);
  const withBrut = calculateReservationQuote({ ...partyOfThree, platform: 'Lodgify', platformGrossAmount: 450 });

  // 1 extra guest × 15 € × 2 nights = 30 €, charged either way…
  assert.equal(withoutBrut.extraGuestSurcharge, 30);
  assert.equal(withBrut.extraGuestSurcharge, 30);
  // …and out of the base on both branches: the tariff never added it, the brut has it removed.
  assert.equal(withoutBrut.touristTaxBaseAccommodation, 200);
  assert.equal(withBrut.touristTaxBaseAccommodation, 420);   // 450 − 30
  db.close();
});

test('a brut that does not even cover its extras is flagged, and floors the base at 0', () => {
  const db = createDb();
  const quote = calculateReservationQuote({
    ...BASE, db, platform: 'Lodgify', platformGrossAmount: 5,
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 0 }],
  });
  // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 7 + 16 — an inconsistent entry, not a
  // negative base and not a silent zero.
  assert.equal(quote.touristTaxBaseAccommodation, 0);
  assert.equal(quote.touristTaxBrutInconsistent, true);
  assert.equal(quote.touristTaxTotal, 0);
  db.close();
});

test('the manual « Prix hébergement ajusté » IS the base, and the discount applies to it', () => {
  const db = createDb();
  const custom = calculateReservationQuote({ ...BASE, db, customPrice: 150 });
  assert.equal(custom.touristTaxBaseAccommodation, 150);

  const discounted = calculateReservationQuote({ ...BASE, db, discountPercent: 25 });
  assert.equal(discounted.touristTaxBaseAccommodation, 150);
  assert.equal(discounted.touristTaxTotal, custom.touristTaxTotal);
  db.close();
});

test('flat per-adult-per-night mode ignores every price', () => {
  const db = createDb({ mode: 'per_day_per_person' });
  const q = calculateReservationQuote({ ...BASE, ...INCLUDED_IN_RATE, db });
  assert.equal(q.touristTaxTotal, 6); // 1.50 × 2 adults × 2 nights
  db.close();
});

test('a frozen past tax keeps its stored amount', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, ...INCLUDED_IN_RATE, db,
    freezeTouristTax: true, frozenTouristTaxTotal: 12.34, frozenTouristTaxRate: 3.21,
  });
  assert.equal(q.touristTaxTotal, 12.34);
  assert.equal(q.touristTaxRate, 3.21);
  db.close();
});
