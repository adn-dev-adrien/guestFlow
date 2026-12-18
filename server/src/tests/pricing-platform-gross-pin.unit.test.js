const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// specs/platforms/platform-payment-entry.md — on a non-direct reservation a set `platformGrossAmount` (the brut the
// guest paid) PINS the total séjour: finalPrice = brut, the accommodation back-solved (= brut − options −
// resources − extra-guest). Empty brut / direct → normal pricing.

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 300, minNights: 1 });
  insertRow(db, 'options', { id: 10, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-03', // 2 nights × 300 = 600
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

test('brut set → finalPrice = brut; accommodation back-solved = brut − (non-complement) options', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Gîtes de France',
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 0 }], // ménage 80, IN the brut (not complement)
    platformGrossAmount: 687,
  });
  assert.equal(q.finalPrice, 687, 'total séjour pinned to the brut');
  assert.equal(q.optionsTotal, 80);
  assert.equal(q.baseAccommodationAdjustedPrice, 607, 'accommodation = 687 − 80');
  assert.equal(q.platformGrossAmount, 687, 'echoed back');
  db.close();
});

test('brut + commission → net perçu = brut − commission', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Gîtes de France',
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 0 }],
    platformGrossAmount: 687, platformCommissionAmount: 61,
  });
  assert.equal(q.finalPrice, 687);
  assert.equal(q.platformNetReceivedAmount, 626, 'net = 687 − 61');
  db.close();
});

// Regression for the operator question (2026-06-22): a complement option (collected ON ARRIVAL) must be
// ADDED ON TOP of the brut, not subtracted from the accommodation. Before the fix the brut back-solve
// subtracted EVERY option (incl. complement), so a complement extra silently lowered the accommodation
// and the total stayed = brut — wrong (the arrival extra is additional to what the platform charged).
test('a complement option is ADDITIONAL to the brut (collected on arrival), not folded into it', () => {
  const db = createDb();
  insertRow(db, 'options', { id: 20, title: 'Lit bébé', priceType: 'per_stay', price: 20 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 20 });
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Gîtes de France',
    selectedOptions: [
      { optionId: 10, quantity: 1, inComplement: 0 }, // ménage 80 — in the brut
      { optionId: 20, quantity: 1, inComplement: 1 }, // lit bébé 20 — collected on arrival (complement)
    ],
    platformGrossAmount: 687, platformCommissionAmount: 61,
  });
  assert.equal(q.baseAccommodationAdjustedPrice, 607, 'accommodation = brut − ménage (the complement extra is NOT subtracted)');
  assert.equal(q.finalPrice, 707, 'total séjour = brut 687 + complement 20');
  assert.equal(q.complementAmount, 20, 'the lit bébé lands in the complément (collected on arrival)');
  // The platform settles the brut (minus commission); the complement (lit bébé, collected on arrival) is
  // on top and NOT part of the platform's payout (specs/platforms/platform-payment-entry.md — écart bug fix).
  assert.equal(q.platformNetReceivedAmount, 626, 'net perçu = brut 687 − commission 61');
  db.close();
});

test('empty brut → normal pricing (regression)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Gîtes de France',
    selectedOptions: [{ optionId: 10, quantity: 1 }],
    platformGrossAmount: '',
  });
  assert.equal(q.finalPrice, 680, '600 nights + 80 ménage'); // not pinned
  db.close();
});

test('direct reservation ignores the brut', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'direct',
    selectedOptions: [{ optionId: 10, quantity: 1 }],
    platformGrossAmount: 687,
  });
  assert.equal(q.finalPrice, 680, 'direct → normal pricing, brut ignored');
  assert.equal(q.platformGrossAmount, null);
  db.close();
});

test('offered option is excluded from the back-solve (accommodation not reduced by a 0 € line)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Airbnb',
    selectedOptions: [{ optionId: 10, quantity: 1, offered: 1 }], // ménage offered → 0 €
    offeredOptionIds: [10],
    platformGrossAmount: 600,
  });
  assert.equal(q.optionsTotal, 0, 'offered → 0');
  assert.equal(q.finalPrice, 600);
  assert.equal(q.baseAccommodationAdjustedPrice, 600, 'accommodation = brut (option is free)');
  db.close();
});

test('brut < (non-complement) options → accommodation clamps to 0 (no negative)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db, platform: 'Airbnb',
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 0 }], // ménage 80, in the brut
    platformGrossAmount: 50, // < 80
  });
  assert.equal(q.baseAccommodationAdjustedPrice, 0, 'accommodation clamps to 0');
  assert.equal(q.finalPrice, 80, 'finalPrice = 0 accommodation + 80 options');
  db.close();
});
