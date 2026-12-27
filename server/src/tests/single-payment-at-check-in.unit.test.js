// ONE payment at check-in — specs/payments/single-payment-at-check-in.md §3.2.
//
// The guest hands over one card for the stay AND the arrival complement. What must hold: every
// bucket keeps its own amount, its own date and its own accounting — nothing moves between them —
// and on top of that the collection is recorded as a group, which dies the moment any bucket it
// names stops being settled.
//
// Same in-memory harness as `sas-stay-payment.unit.test.js` (the contribution capture needs the
// pricing tables), plus the two columns this spec adds.

const { todayIso: localTodayIso } = require('../shared/localDate');
const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, settings, property, client, reservation: seedReservation } = require('./testDb');

const TODAY = localTodayIso();

function makeDb() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  // the old hand-built columns read as these defaults; the real table's differ, so the test's own are written out
  property(db, {
    id: 1, name: 'Logement', defaultCautionAmount: 0, depositPercent: 30, balanceDaysBefore: 7, defaultCheckIn: '15:00', defaultCheckOut: '10:00',
    touristTaxPerDayPerPerson: 0, touristTaxMode: 'per_day_per_person', touristTaxPercentage: 0, touristTaxDepartmentPercentage: 0,
    touristTaxFixedAmount: 0, basePriceIncludedGuests: 0, extraGuestPrice: 0, depositEnabled: 1,
  });
  client(db, { id: 1 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

// Default stay: 2 nights × 100 €. A last-minute booking carries NO acompte — the whole
// pre-arrival total sits in the solde (pricing.js via isLastMinuteStay).
function seedStay(db, overrides = {}) {
  const merged = {
    propertyId: 1, clientId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
    adults: 2, finalPrice: 200, totalPrice: 200,
    depositAmount: 0, balanceAmount: 200, depositPaid: 0, balancePaid: 0,
    ...overrides,
  };
  const id = seedReservation(db, { checkInTime: '15:00', checkOutTime: '10:00', ...merged });
  for (const date of ['2026-07-10', '2026-07-11']) insertRow(db, 'reservation_nights', { reservationId: id, date, price: 100 });
  return id;
}

const rowOf = (db, id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);

const groupOf = (db, id) => {
  const raw = rowOf(db, id).arrivalPaymentGroup;
  return raw ? JSON.parse(raw) : null;
};

// A last-minute stay (200 € in the solde) that also owes a 50 € arrival complement — the shape the
// whole spec is about.
const seedBoth = (db) => seedStay(db, { complementAmount: 50 });

// specs/payments/single-payment-at-check-in.md rule 6
test('« CB / Chèque » once: both sides settled, one group, and no amount moved', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);

  model.commitArrivalSas(id, {
    stayPaid: true, stayPaidCash: false,
    complementSettled: true, complementPaidCash: false,
    groupArrivalPayment: true,
  });

  const row = rowOf(db, id);
  assert.equal(row.balancePaid, 1);
  assert.equal(row.balancePaidDate, TODAY);
  assert.equal(row.balancePaidCash, 0);
  assert.equal(row.complementPaid, 1);
  assert.equal(row.complementPaidDate, TODAY);
  assert.equal(row.complementPaidCash, 0);
  // Ownership: both sides are the SAS's own, so a re-open may undo them.
  assert.equal(row.balancePaidAtArrival, 1);
  assert.equal(row.complementPaidAtArrival, 1);
  // The group says what really happened — 200 € of solde + 50 € of complément.
  assert.deepEqual(groupOf(db, id), {
    at: TODAY, cash: 0, total: 250, buckets: ['balance', 'complement'], means: 'card',
  });
  // The invariant this feature must never break: the buckets keep their own amounts.
  assert.equal(row.balanceAmount, 200);
  assert.equal(row.complementAmount, 50);
});

// specs/payments/single-payment-at-check-in.md rule 15
test('« Payé en liquide » once: both sides off the books, and the group says so', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);

  model.commitArrivalSas(id, {
    stayPaid: true, stayPaidCash: true,
    complementSettled: true, complementPaidCash: true,
    groupArrivalPayment: true,
  });

  const row = rowOf(db, id);
  assert.equal(row.balancePaidCash, 1);
  assert.equal(row.complementPaidCash, 1);
  assert.equal(groupOf(db, id).cash, 1);
});

// specs/payments/single-payment-at-check-in.md rule 2
test('« Plus tard » writes nothing on either side, and no group', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);

  model.commitArrivalSas(id, {
    stayPaid: false, complementSettled: false, groupArrivalPayment: false,
  });

  const row = rowOf(db, id);
  assert.equal(row.balancePaid, 0);
  assert.equal(row.complementPaid, 0);
  assert.equal(groupOf(db, id), null);
  // Each side keeps its own meaning of « later »: the complement is recalled at the check-out.
  assert.equal(row.complementDeferredToCheckout, 1);
});

// specs/payments/single-payment-at-check-in.md rule 9
test('re-opening the SAS and choosing « Plus tard » undoes BOTH sides and dissolves the group', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);

  model.commitArrivalSas(id, {
    stayPaid: true, complementSettled: true, groupArrivalPayment: true,
  });
  assert.notEqual(groupOf(db, id), null);

  model.commitArrivalSas(id, {
    stayPaid: false, complementSettled: false, groupArrivalPayment: false,
  });

  const row = rowOf(db, id);
  assert.equal(row.balancePaid, 0);
  assert.equal(row.balancePaidDate, null);
  assert.equal(row.balancePaidAtArrival, 0);
  assert.equal(row.complementPaid, 0);
  assert.equal(row.complementPaidAtArrival, 0);
  assert.equal(groupOf(db, id), null, 'the fiche must stop announcing a payment that was undone');
});

// specs/payments/single-payment-at-check-in.md rule 4
test('« Régler séparément » keeps the v2.8.0 behaviour: two settlements, no group', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);

  // The stay collected, the complement deferred to the check-out — the case collect-stay-payment-at-check-in's recap exists for.
  model.commitArrivalSas(id, {
    stayPaid: true, complementSettled: false, groupArrivalPayment: undefined,
  });

  const row = rowOf(db, id);
  assert.equal(row.balancePaid, 1);
  assert.equal(row.complementPaid, 0);
  assert.equal(groupOf(db, id), null, 'nothing was collected in one gesture');
});

// specs/payments/single-payment-at-check-in.md rule 7
test('a single bucket settled alone is not a group', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  // Nothing owed on the stay: only the complement is collectible.
  const id = seedStay(db, { balanceAmount: 0, balancePaid: 1, complementAmount: 50 });

  model.commitArrivalSas(id, {
    stayPaid: true, complementSettled: true, groupArrivalPayment: true,
  });

  assert.equal(groupOf(db, id), null, 'one bucket is an ordinary payment, not a « paiement unique »');
  assert.equal(rowOf(db, id).complementPaid, 1);
});

// specs/payments/single-payment-at-check-in.md rule 8
test('un-ticking the solde from the fiche dissolves the group', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);
  model.commitArrivalSas(id, { stayPaid: true, complementSettled: true, groupArrivalPayment: true });

  model.releaseStayBucket(id, 'balance');

  assert.equal(groupOf(db, id), null);
  assert.equal(rowOf(db, id).balancePaidAtArrival, 0);
});

// specs/payments/single-payment-at-check-in.md rule 8
test('un-ticking the complement from the fiche dissolves the group', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);
  model.commitArrivalSas(id, { stayPaid: true, complementSettled: true, groupArrivalPayment: true });

  model.releaseComplementBucket(id);

  assert.equal(groupOf(db, id), null);
  assert.equal(rowOf(db, id).complementPaidAtArrival, 0);
});

// specs/payments/single-payment-at-check-in.md rule 8
test('releasing a bucket the group never named leaves it alone', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);
  model.commitArrivalSas(id, { stayPaid: true, complementSettled: true, groupArrivalPayment: true });

  // The acompte is 0 € on a last-minute stay: it is not part of the collection.
  model.releaseStayBucket(id, 'deposit');

  assert.notEqual(groupOf(db, id), null, 'a group only dies with a bucket it actually named');
});

test('omitting groupArrivalPayment leaves an existing group untouched', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedBoth(db);
  model.commitArrivalSas(id, { stayPaid: true, complementSettled: true, groupArrivalPayment: true });
  const before = groupOf(db, id);

  // A later commit that never ran the settlement steps (the operator only fixed a breakfast count).
  model.commitArrivalSas(id, { breakfastPastries: 2 });

  assert.deepEqual(groupOf(db, id), before);
});
