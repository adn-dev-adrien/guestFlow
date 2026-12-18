// The stay itself collected at check-in — specs/sas/collect-stay-payment-at-check-in.md §3.3.
//
// Drives `commitArrivalSas` against an in-memory schema carrying both the SAS tables and the
// pricing/contrib ones, because settling the acompte / solde also captures the per-bucket
// contribution snapshot the accounting export reads afterwards.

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

// specs/sas/collect-stay-payment-at-check-in.md rule 13
test('« CB / Chèque » settles the whole remaining stay and captures the contribs', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db);

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: false });

  const after = rowOf(db, id);
  assert.equal(after.balancePaid, 1);
  assert.equal(after.balancePaidDate, TODAY);
  assert.equal(after.balancePaidCash, 0);
  assert.equal(after.balancePaidAtArrival, 1);
  // The whole solde is accommodation here — the conservation invariant of the capture.
  assert.equal(after.accommodationSoldeContribTtc, 200);
  // Nothing owed on the acompte (0 €, not applicable) → never marked.
  assert.equal(after.depositPaid, 0);
  assert.equal(after.depositPaidAtArrival, 0);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 17
test('« Payé en liquide » flags the caisse interne on the settled bucket', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db);

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: true });

  const after = rowOf(db, id);
  assert.equal(after.balancePaid, 1);
  assert.equal(after.balancePaidCash, 1);
  assert.equal(after.balancePaidAtArrival, 1);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 4
test('both unpaid buckets are settled together — the guest pays « le séjour », not two lines', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db, { depositAmount: 60, balanceAmount: 140 });

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: false });

  const after = rowOf(db, id);
  assert.equal(after.depositPaid, 1);
  assert.equal(after.balancePaid, 1);
  assert.equal(after.depositPaidAtArrival, 1);
  assert.equal(after.balancePaidAtArrival, 1);
  assert.equal(after.accommodationAcompteContribTtc, 60);
  // Balance capture = what the line still owes after the acompte snapshot.
  assert.equal(after.accommodationSoldeContribTtc, 140);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 15
test('an acompte already paid before the check-in keeps its date and gets NO marker', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  // A deposit collected before the stay carries its own contrib snapshot, captured at that flip.
  const id = seedStay(db, {
    depositAmount: 60, balanceAmount: 140, depositPaid: 1, depositPaidDate: '2026-06-01',
    accommodationAcompteContribTtc: 60,
  });

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: true });

  const after = rowOf(db, id);
  assert.equal(after.depositPaidDate, '2026-06-01');
  assert.equal(after.depositPaidCash, 0);          // the wire transfer is not caisse interne
  assert.equal(after.depositPaidAtArrival, 0);     // not ours
  assert.equal(after.balancePaid, 1);
  assert.equal(after.balancePaidCash, 1);
  assert.equal(after.balancePaidAtArrival, 1);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 1
test('a disabled acompte is not applicable — only the solde is collected', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  // `depositDisabled`: the engine already routed the whole pre-arrival total to the solde; the
  // stale `depositAmount` must not resurrect an acompte to collect.
  const id = seedStay(db, { depositAmount: 60, balanceAmount: 200, depositDisabled: 1 });

  model.commitArrivalSas(id, { stayPaid: true });

  const after = rowOf(db, id);
  assert.equal(after.depositPaid, 0);
  assert.equal(after.depositPaidAtArrival, 0);
  assert.equal(after.balancePaid, 1);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 14
test('« Pas maintenant » on a re-opened SAS undoes ITS OWN settlement and clears the contribs', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db, {
    depositAmount: 60, balanceAmount: 140, depositPaid: 1, depositPaidDate: '2026-06-01',
    accommodationAcompteContribTtc: 60,
  });

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: true });
  model.commitArrivalSas(id, { stayPaid: false });

  const after = rowOf(db, id);
  // The solde it collected goes back to unpaid, cash flag and marker cleared, contribs released…
  assert.equal(after.balancePaid, 0);
  assert.equal(after.balancePaidDate, null);
  assert.equal(after.balancePaidCash, 0);
  assert.equal(after.balancePaidAtArrival, 0);
  assert.equal(after.accommodationSoldeContribTtc, null);
  // …and the acompte paid by transfer before the stay is untouched.
  assert.equal(after.depositPaid, 1);
  assert.equal(after.depositPaidDate, '2026-06-01');
});

// specs/sas/collect-stay-payment-at-check-in.md rule 14
test('re-committing the same settlement keeps the original paid date (money never moves twice)', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db);

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: false });
  db.prepare("UPDATE reservations SET balancePaidDate = '2026-07-10' WHERE id = ?").run(id);
  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: true });

  const after = rowOf(db, id);
  assert.equal(after.balancePaidDate, '2026-07-10');
  assert.equal(after.balancePaidCash, 1);          // the mode can still be corrected
});

// specs/sas/collect-stay-payment-at-check-in.md rule 6
test('the step never ran (`stayPaid` absent) → the stay buckets are left strictly alone', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db, { depositAmount: 60, balanceAmount: 140 });

  model.commitArrivalSas(id, { complementItems: [] });

  const after = rowOf(db, id);
  assert.equal(after.depositPaid, 0);
  assert.equal(after.balancePaid, 0);
  assert.equal(after.balancePaidAtArrival, 0);
  assert.equal(after.arrivalSasDoneAt !== null, true);   // the rest of the check-in did commit
});

// specs/sas/collect-stay-payment-at-check-in.md rule 15
test('releaseStayBucket: a bucket written from the fiche stops being the SAS\'s', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const id = seedStay(db);

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: true });
  model.releaseStayBucket(id, 'balance');

  const after = rowOf(db, id);
  assert.equal(after.balancePaid, 1);              // the payment itself stands
  assert.equal(after.balancePaidCash, 0);          // but it is no longer caisse interne
  assert.equal(after.balancePaidAtArrival, 0);     // and the SAS may no longer undo it
});

// specs/sas/collect-stay-payment-at-check-in.md rule 2
test('a stay whose stored solde disagrees with the engine is STILL collected (stored-money path)', () => {
  // The common OTA case: the stored solde is the platform's figure, the engine re-derives another
  // number, and the conservation invariant of the capture cannot hold. Losing the whole check-in over
  // it would cost the caution, the upsells and the planning flags — for something the operator cannot
  // fix at the door (specs/sas/collect-stay-payment-at-check-in.md §3.3 rule 13, revised 2026-08-30).
  const db = makeDb();
  const model = createReservationsModel(db);
  // 2 nights × 100 € priced by the engine, but the platform settles 313,48 €.
  const id = seedStay(db, {
    platform: 'Booking', finalPrice: 313.48, totalPrice: 313.48, balanceAmount: 313.48,
  });

  model.commitArrivalSas(id, { stayPaid: true, stayPaidCash: false });

  const after = rowOf(db, id);
  assert.equal(after.balancePaid, 1, 'the money is recorded');
  assert.equal(after.balancePaidAtArrival, 1);
  // specs/payments/reservation-payment-ledger.md rule 46 — no contribution on this stay yet: the solde stays on
  // the stored-money path of the export (a stored split would flip its whole reservation).
  assert.equal(after.accommodationSoldeContribTtc, null, 'no contribution written');
  assert.equal(after.arrivalSasDoneAt !== null, true, 'and the check-in is not lost');
});

test('captureStayContribs reports whether the snapshot could be taken', () => {
  const db = makeDb();
  const model = createReservationsModel(db);
  const ok = seedStay(db);
  const ko = seedStay(db, { finalPrice: 313.48, totalPrice: 313.48, balanceAmount: 313.48 });
  assert.equal(model.captureStayContribs(ok, 'balance'), true);
  assert.equal(model.captureStayContribs(ko, 'balance'), false);
});
