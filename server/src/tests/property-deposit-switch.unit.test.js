// The logement-level « Acompte » switch (specs/payments/property-deposit-switch.md).
// `properties.depositEnabled = 0` means this property has NO acompte — direct bookings, platform
// bookings and the website alike — so the solde absorbs the whole pre-arrival total. The one thing
// the switch must never do is rewrite an acompte that was already encaissé (rule 4): that money
// produced an accounting entry, and collapsing it afterwards would desynchronise the export.

const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const devisModel = require('../domains/devis/models/devisModel');
const { testDb, insertRow } = require('./testDb');

function freshDb({ depositEnabled = 0, depositPercent = 30 } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10, directDepositEnabled: 1 }); // the hand table lacked the general switch (read as on); the real default is 0
  insertRow(db, 'properties', { id: 1, name: 'Maison test', depositPercent, depositEnabled });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

const BASE = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-13', // 3 nights × 100 = 300 TTC pre-arrival
  checkInTime: '15:00',
  checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0,
  selectedOptions: [], customOptions: [], selectedResources: [],
  depositPaid: false, balancePaid: false,
  discountPercent: 0, customPrice: '',
};

// Rule 3 — ON restores today's behaviour in full.
test('switch ON: the acompte is the usual percentage of the pre-arrival total', () => {
  const db = freshDb({ depositEnabled: 1, depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE, db, bookingDate: '2026-03-01' });
  assert.equal(q.depositAmount, 90);
  assert.equal(q.balanceAmount, 210);
  assert.equal(q.depositDueDate, '2026-03-08');
  db.close();
});

// Rule 2 — OFF means this logement has no acompte, whatever `depositPercent` says.
test('switch OFF: no acompte at all — the solde absorbs the stay and the deadline disappears', () => {
  const db = freshDb({ depositEnabled: 0, depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE, db, bookingDate: '2026-03-01' });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 300);
  assert.equal(q.depositAmount + q.balanceAmount, q.finalPrice);
  assert.equal(q.depositDueDate, null, 'a deadline on a €0 line would only confuse the UI');
  assert.notEqual(q.balanceDueDate, null, 'the single payment keeps its échéance');
  db.close();
});

test('switch OFF never rewrites an acompte already encaissé (rule 4)', () => {
  const db = freshDb({ depositEnabled: 0, depositPercent: 30 });
  const q = calculateReservationQuote({
    ...BASE, db, depositPaid: true, depositAmount: 90, balanceAmount: 210,
  });
  assert.equal(q.depositAmount, 90, 'the money left the guest account and was booked');
  assert.equal(q.balanceAmount, 210);
  // And when both échéances are settled, the stored split is preserved wholesale.
  const settled = calculateReservationQuote({
    ...BASE, db, depositPaid: true, balancePaid: true, depositAmount: 90, balanceAmount: 210,
  });
  assert.equal(settled.depositAmount, 90);
  assert.equal(settled.balanceAmount, 210);
  db.close();
});

test('switch OFF outranks a manual acompte override (rule 5)', () => {
  // With the switch OFF the property page offers no acompte setting at all, so a frozen override
  // would be an amount nobody can see or explain.
  const db = freshDb({ depositEnabled: 0, depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE, db, depositAmountOverride: 120 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 300);
  db.close();
});

test('switch OFF applies to a platform that takes the acompte too (rule 6)', () => {
  const db = freshDb({ depositEnabled: 0, depositPercent: 30 });
  const q = calculateReservationQuote({ ...BASE, db, platform: 'Airbnb', platformTakesDeposit: 1 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 300);
  // Same guard as the direct branch: a paid acompte stays where it is.
  const paid = calculateReservationQuote({
    ...BASE, db, platform: 'Airbnb', platformTakesDeposit: 1, depositPaid: true, depositAmount: 90,
  });
  assert.equal(paid.depositAmount, 90);
  assert.equal(paid.balanceAmount, 210);
  db.close();
});

// Rule 3 again, on the platform chain: `platformTakesDeposit` keeps its meaning when the switch is ON.
test('switch ON keeps the platform rules intact — regression', () => {
  const db = freshDb({ depositEnabled: 1, depositPercent: 30 });
  const takes = calculateReservationQuote({ ...BASE, db, platform: 'Airbnb', platformTakesDeposit: 1 });
  assert.equal(takes.depositAmount, 90);
  const doesNot = calculateReservationQuote({ ...BASE, db, platform: 'Airbnb', platformTakesDeposit: 0 });
  assert.equal(doesNot.depositAmount, 0);
  assert.equal(doesNot.balanceAmount, 300);
  db.close();
});

// Rule 8 — the legacy devis derivation, the one that re-invents a split for an old row storing
// neither depositAmount nor balanceAmount, must not resurrect an acompte the property does not have.
test('the legacy devis derivation returns no acompte when the property is disabled', () => {
  const model = devisModel.buildModel(testDb());
  const row = {
    finalPrice: 300, touristTaxTotal: 0, depositAmount: null, balanceAmount: null,
    startDate: '2026-07-10', createdAt: '2026-03-01', validUntil: '2026-03-31',
  };
  const off = model.resolvePaymentSchedule(row, { depositPercent: 30, depositEnabled: 0, balanceDaysBefore: 30 });
  assert.equal(off.depositAmount, 0);
  assert.equal(off.balanceAmount, 300);
  assert.equal(off.depositDueDate, null);

  const on = model.resolvePaymentSchedule(row, { depositPercent: 30, depositEnabled: 1, balanceDaysBefore: 30 });
  assert.equal(on.depositAmount, 90);
  assert.equal(on.balanceAmount, 210);
});
