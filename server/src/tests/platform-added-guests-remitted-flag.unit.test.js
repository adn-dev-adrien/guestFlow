// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, loop 2 finance-devis-c1) — on a platform that remits the tax itself, the « Taxe de séjour en complément »
// flag has no meaning: our only tax there is the added guests', already collected in the complement, so the flag never erases it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');
const MODES = { reversed: [1, 0], remits: [1, 1] };

// 2 nights × 300 = 600 ; 2 guests free ; 20 €/guest/night ; 1,20 €/adult/night ; brut 650 (supplement 120 not in it: paid party 2).
function createDb(mode) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite', basePriceIncludedGuests: 2, extraGuestPrice: 20, extraGuestPriceUnit: 'per_night', touristTaxPerDayPerPerson: 1.2, touristTaxMode: 'per_day_per_person' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 300, minNights: 1 });
  db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES ('Canal', ?, ?)").run(...MODES[mode]);
  return db;
}

const BASE = {
  // date-literal-ok: a fixed future stay, nothing here compares it with today
  propertyId: 1, startDate: '2027-05-01', endDate: '2027-05-03', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '', platform: 'Canal', platformGrossAmount: 650, platformPaidGuests: 2, platformPaidAdults: 2,
};
const REVERSED_BOX = { platformTouristTaxAmount: 4.8, platformGrossAmount: 645.2 };

const quote = (mode, input = {}) => {
  const db = createDb(mode);
  try { return calculateReservationQuote({ ...BASE, ...(mode === 'reversed' ? REVERSED_BOX : {}), db, ...input }); } finally { db.close(); }
};
const FROZEN = { freezeTouristTax: true, frozenTouristTaxRate: 1.2, frozenTouristTaxOccupants: 2, frozenTouristTaxBaseHt: 0 };

for (const [label, adults, expected] of [['+1 adult', 3, 2.4], ['+2 adults', 4, 4.8]]) {
  test(`rule 3 — remitting platform with the complement flag on, ${label}: the added tax is kept in the total and the complement`, () => {
    const q = quote('remits', { adults, touristTaxInComplement: true });
    assert.equal(q.touristTaxAddedGuestsAmount, expected);
    assert.equal(q.touristTaxTotal, expected);
    assert.equal(q.touristTaxAddedGuestsAdults, adults - 2);
    assert.equal(q.touristTaxPlatformAmount, Math.round((q.touristTaxOriginalTotal - expected) * 100) / 100, 'the struck part stays the sold party only');
    const same = quote('remits', { adults });
    assert.equal(q.complementAmount, same.complementAmount, 'the flag moves nothing on an offered tax');
    assert.equal(q.finalPrice, same.finalPrice);
  });
}

test('rule 3 — remitting platform, flag on, solde paid (frozen): the added tax is still counted once', () => {
  const q = quote('remits', { ...FROZEN, adults: 4, touristTaxInComplement: true, frozenTouristTaxTotal: 0, storedTouristTaxAddedGuests: 0 });
  assert.equal(q.touristTaxTotal, 4.8);
});

test('rule 3 — the flag still forces the whole tax to the complement on a reversing platform (not an offered tax)', () => {
  const flagged = quote('reversed', { adults: 3, touristTaxInComplement: true });
  assert.equal(flagged.touristTaxTotal, 7.2, 'whole tax');
  assert.equal(flagged.touristTaxAddedGuestsAmount, 0, 'no separate added share: the whole tax is already in the complement');
});

test('rule 3 — nobody added: a remitting platform with the flag on still owes nothing', () => {
  const q = quote('remits', { touristTaxInComplement: true });
  assert.equal(q.touristTaxTotal, 0);
  assert.equal(q.touristTaxAddedGuestsAmount, 0);
});
