const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { testDb, insertRow } = require('./testDb');

// Manual deposit override (specs/payments/editable-deposit-amount.md).
// When `depositAmountOverride` is a number, the engine must:
//   - freeze the deposit at that value (clamped to [0, preArrival])
//   - let balanceAmount absorb the rest of the pre-arrival total
//   - keep the deposit frozen across recomputes — a later tariff change (added option) grows the
//     balance, never the deposit
//   - yield precedence to the platform / depositDisabled / paid branches
// When NULL/''/undefined, the engine keeps the percentage-based behaviour (no regression).

function freshDb({ depositPercent = 30 } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10, directDepositEnabled: 1 }); // the hand table lacked the switch (read as on); the real default is 0
  insertRow(db, 'properties', { depositEnabled: 1, id: 1, name: 'Maison test', depositPercent: depositPercent });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  // One per-stay option (50 €) the tests can add to grow the pre-arrival total.
  insertRow(db, 'options', { id: 1, title: 'Ménage', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-13', // 3 nights × 100 = 300 TTC pre-arrival
  checkInTime: '15:00',
  checkOutTime: '10:00',
  adults: 2,
  children: 0,
  teens: 0,
  selectedOptions: [],
  customOptions: [],
  selectedResources: [],
  depositPaid: false,
  balancePaid: false,
  discountPercent: 0,
  customPrice: '',
};

test('no override (rule 2): deposit follows property.depositPercent — regression', () => {
  const db = freshDb({ depositPercent: 30 });
  for (const override of [null, undefined, '']) {
    const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: override });
    assert.equal(q.depositAmount, 90); // 30% of 300
    assert.equal(q.balanceAmount, 210);
    assert.equal(q.depositAmount + q.balanceAmount, q.finalPrice);
  }
  db.close();
});

test('override set (rule 3): deposit frozen at the manual value, balance = preArrival − override', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 100 });
  assert.equal(q.depositAmount, 100);
  assert.equal(q.balanceAmount, 200); // 300 − 100
  assert.equal(q.depositAmount + q.balanceAmount, q.finalPrice);
  db.close();
});

test('override + added option (rule 3): the new option amount lands in the solde, not the acompte', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db, depositAmountOverride: 100,
    selectedOptions: [{ optionId: 1, quantity: 1 }], // +50 → preArrival 350
  });
  assert.equal(q.depositAmount, 100); // unchanged
  assert.equal(q.balanceAmount, 250); // 350 − 100, absorbed the +50
  db.close();
});

test('override > preArrival (rule 4): deposit clamped to preArrival, balance 0', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 9999 });
  assert.equal(q.depositAmount, 300); // clamped to the whole pre-arrival total
  assert.equal(q.balanceAmount, 0);
  db.close();
});

test('override = 0 (edge): explicit zero deposit, full balance — distinct from auto', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 0 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 300);
  db.close();
});

test('override stays frozen across repeated recomputes', () => {
  const db = freshDb({ depositPercent: 30 });
  const q1 = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 120 });
  const q2 = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 120 });
  assert.equal(q1.depositAmount, 120);
  assert.equal(q2.depositAmount, 120);
  assert.equal(q1.balanceAmount, 180);
  assert.equal(q2.balanceAmount, 180);
  db.close();
});

test('depositDisabled wins over the override (edge): deposit 0, balance absorbs all', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 100, depositDisabled: 1 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 300);
  db.close();
});

test('platform reservation ignores the override (edge): no deposit on a non-direct platform', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, depositAmountOverride: 100, platform: 'Airbnb' });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 300);
  db.close();
});

test('paid deposit takes precedence over the override branch (uses the stored depositAmount)', () => {
  const db = freshDb({ depositPercent: 30 });
  const q = calculateReservationQuote({
    ...BASE_INPUTS, db, depositAmountOverride: 100, depositPaid: true, depositAmount: 90,
  });
  // depositPaid branch wins: the frozen-at-payment amount (90) is used, not the live override.
  assert.equal(q.depositAmount, 90);
  assert.equal(q.balanceAmount, 210);
  db.close();
});
