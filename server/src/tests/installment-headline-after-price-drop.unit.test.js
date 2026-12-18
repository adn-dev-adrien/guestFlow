// specs/payments/reservation-payment-ledger.md rule 48 (spec review of 2026-10-27, agent 3 F4) — after a price drop
// below an installment plan (direct-installments rule 8: nothing is lowered), the fiche's headline said
// « Total du séjour 415 · Total perçu 515 » stored and « 415 » live, while 172 € had been collected. The
// plan now counts for the stay (or for what it collected, when more), live and stored alike.
const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { quoteHeadline, storedNetTotal } = require('../domains/pricing/utils/quoteHeadline');
const { testDb, insertRow, settings, property, option, reservation } = require('./testDb');

function engineDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Maison', depositPercent: 30, balanceDaysBefore: 7 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  option(db, { id: 1, title: 'Ménage', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  return db;
}

const STAY = {
  propertyId: 1, startDate: '2027-07-10', endDate: '2027-07-13', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  depositPaid: false, balancePaid: false, discountPercent: 0, customPrice: '', bookingDate: '2026-10-01',
};

function planOn(db, bookingId, rows) {
  reservation(db, { id: bookingId, propertyId: 1 });
  rows.forEach(([amountCents, paid], i) => insertRow(db, 'reservation_installments', {
    reservationId: bookingId, number: i + 1, dueDate: `2026-1${i}-27`, amountCents, paid: paid ? 1 : 0,
  }));
}


test('F4 — a plan above the stay after a drop: live and stored headlines agree on the stay', () => {
  const db = engineDb();
  planOn(db, 42, [[17200, true], [17200, false], [17100, false]]);
  const live = calculateReservationQuote({ ...STAY, db, bookingId: 42 });
  assert.equal(live.preArrivalAmount, 300);
  assert.equal(live.sejourNetTotal, 300, 'the plan counts for the stay, not for the 515 € it schedules');
  const stored = storedNetTotal({ finalPrice: 300, installmentsPaidAmount: 172, installmentsUnpaidAmount: 343, installmentsTarget: 300 });
  assert.equal(stored, live.sejourNetTotal);
  assert.deepEqual(quoteHeadline({ finalPrice: 300, sejourNetTotal: stored }), { label: 'Total du séjour', amount: 300, secondary: null });
});

test('F4 — money collected above the stay stays counted, live and stored', () => {
  const db = engineDb();
  planOn(db, 43, [[17200, true], [17200, true], [17100, false]]);
  const live = calculateReservationQuote({ ...STAY, db, bookingId: 43 });
  assert.equal(live.sejourNetTotal, 344);
  // Rule 33 of direct-installments — a covered plan owes nothing more: unpaid aggregate 0.
  assert.equal(storedNetTotal({ finalPrice: 300, installmentsPaidAmount: 344, installmentsUnpaidAmount: 0, installmentsTarget: 300 }), 344);
});

test('F4 — a plan without a drop is unchanged: every installment counts', () => {
  assert.equal(storedNetTotal({ finalPrice: 500, touristTaxTotal: 15, installmentsPaidAmount: 172, installmentsUnpaidAmount: 343, installmentsTarget: 515 }), 515);
  assert.equal(storedNetTotal({ finalPrice: 500, installmentsPaidAmount: 515, installmentsUnpaidAmount: 0, installmentsTarget: 515 }), 515);
});
