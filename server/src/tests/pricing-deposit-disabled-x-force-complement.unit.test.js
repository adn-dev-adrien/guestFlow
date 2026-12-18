const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow } = require('./testDb');

// Cross-feature interaction tests: `depositDisabled` (specs/payments/disable-deposit-per-reservation.md)
// composed with per-item routing to Complément (specs/sas/force-item-to-complement.md). Both
// features modify the deposit/balance/complement split in the engine; this file pins their
// expected interaction so neither side can silently break the other.

function freshDb({ withTax = false, withOption = false } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10, directDepositEnabled: 1 }); // the hand table lacked the switch (read as on); the real default is 0
  insertRow(db, 'properties', { depositEnabled: 1, id: 1, name: 'Logement', touristTaxPerDayPerPerson: withTax ? 1 : 0 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  if (withOption) {
    insertRow(db, 'options', { id: 10, title: 'Lit supp.', priceType: 'per_stay', price: 50 });
    insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  }
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-12', // 2 nights × 100 = 200 €
  checkInTime: '15:00',
  checkOutTime: '10:00',
  adults: 2,
  children: 0,
  teens: 0,
  selectedOptions: [],
  customOptions: [],
  selectedResources: [],
  discountPercent: 0,
  customPrice: '',
};

test('depositDisabled + no force flag: balance absorbs full preArrival (same as deposit-disabled alone)', () => {
  const db = freshDb();
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositDisabled: 1 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 0);
  db.close();
});

test('depositDisabled + forced option: balance absorbs non-forced preArrival, forced option lands in complément', () => {
  const db = freshDb({ withOption: true });
  // Stay 200 + option 50 = 250. Forced → preArrival = 200 (excluding option). depositDisabled
  // → deposit = 0, balance = 200. Complément = 50 (the forced option).
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositDisabled: 1,
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 1 }],
  });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 50);
  assert.equal(q.forcedItemsTotal, 50);
  db.close();
});

test('depositDisabled + forced tax: balance covers accommodation, tax lands in complément', () => {
  const db = freshDb({ withTax: true });
  // 2 adults × 2 nights × 1€ = 4€ tax. depositDisabled + touristTaxInComplement.
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    platform: 'direct',
    depositDisabled: 1,
    touristTaxInComplement: 1,
  });
  assert.equal(q.touristTaxTotal, 4);
  assert.equal(q.depositAmount, 0);
  // Balance = preArrival (excluding the forced tax) = finalPrice = 200.
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 4);
  db.close();
});

test('depositDisabled + forced option + forced tax: complement carries both, balance covers accommodation', () => {
  const db = freshDb({ withTax: true, withOption: true });
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    platform: 'direct',
    depositDisabled: 1,
    touristTaxInComplement: 1,
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 1 }],
  });
  // Stay = 200 + 50 = 250 TTC. Tax = 4. Total = 254. Forced option + tax → complement = 54.
  // Balance = preArrival (accommodation only) = 200. Deposit = 0 (disabled).
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 54);
  assert.equal(q.forcedItemsTotal, 50);
  db.close();
});

test('depositDisabled wins over depositPaid: stale paid flag does not override the disable', () => {
  // Regression guard: if a reservation was paid then later marked disabled, the disabled
  // branch must still apply (deposit=0, balance absorbs). This is the rationale for the
  // controller's `effectiveDepositPaid = depositDisabled ? false : ...` mirror.
  const db = freshDb();
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositDisabled: 1,
    depositPaid: true,
    balancePaid: false,
    depositAmount: 60, // would have been the auto split — must be ignored
  });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  db.close();
});

test('OFF state (regression): depositDisabled=0 with forced option behaves identically to force-only', () => {
  const db = freshDb({ withOption: true });
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db,
    depositDisabled: 0,
    selectedOptions: [{ optionId: 10, quantity: 1, inComplement: 1 }],
  });
  // preArrival = 200 (excludes forced option). Auto split 30 % / 70 %: 60 / 140.
  assert.equal(q.depositAmount, 60);
  assert.equal(q.balanceAmount, 140);
  assert.equal(q.complementAmount, 50);
  db.close();
});
