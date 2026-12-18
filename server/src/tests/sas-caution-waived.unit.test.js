// specs/sas/arrival-departure-sas.md rule 31 (2026-11-12, manual trial of 4.0.0) — « Non » on the check-in's caution page:
// no caution is taken for the stay. Stored as a marker on the reservation; the effective caution reads 0 while it is
// set, so the fiche, the ledger (« Caution · Sans objet », reservation-payment-ledger rule 74) and the departure SAS
// (no caution to return) read the same thing. A caution received afterwards clears it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { create: createReservationsModel, __test: { resolveEffectiveCaution } } = require('../domains/reservations/models/reservationsModel');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');
const { testDb, property, reservation } = require('./testDb');

function makeDb() {
  const db = testDb();
  // specs/payments/caution-live-from-property.md §3 — commitArrivalSas freezes the property's caution on receipt.
  property(db, { id: 7, defaultCautionAmount: 500 });
  reservation(db, { id: 1, propertyId: 7, adults: 2, cautionAmount: 0 });
  return { db, model: createReservationsModel(db) };
}

const effective = (db) => resolveEffectiveCaution({ ...db.prepare('SELECT * FROM reservations WHERE id = 1').get(), propertyDefaultCautionAmount: 500 });
const row = (db) => db.prepare('SELECT cautionReceived, cautionWaived, cautionAmount FROM reservations WHERE id = 1').get();

test('the caution is live from the property until « Non » is answered, then reads 0', () => {
  const { db, model } = makeDb();
  assert.equal(effective(db), 500);
  model.commitArrivalSas(1, { cautionReceived: false, cautionWaived: true });
  assert.deepEqual(row(db), { cautionReceived: 0, cautionWaived: 1, cautionAmount: 0 });
  assert.equal(effective(db), 0);
});

test('the answer can be changed on a re-edit: the caution is asked again', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { cautionReceived: false, cautionWaived: true });
  model.commitArrivalSas(1, { cautionReceived: false, cautionWaived: false });
  assert.equal(row(db).cautionWaived, 0);
  assert.equal(effective(db), 500);
});

test('a caution not asked about this run (tri-state undefined) leaves the marker alone', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { cautionReceived: false, cautionWaived: true });
  model.commitArrivalSas(1, {});
  assert.equal(row(db).cautionWaived, 1);
});

test('receiving the caution afterwards clears « Non » and freezes the property amount', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { cautionReceived: false, cautionWaived: true });
  model.commitArrivalSas(1, { cautionReceived: true, cautionWaived: false });
  assert.deepEqual(row(db), { cautionReceived: 1, cautionWaived: 0, cautionAmount: 500 });
});

test('a caution already held is never waived', () => {
  const { db, model } = makeDb();
  model.commitArrivalSas(1, { cautionReceived: true });
  model.commitArrivalSas(1, { cautionWaived: true });
  assert.equal(row(db).cautionWaived, 0);
  assert.equal(effective(db), 500);
});

test('the ledger reads « Caution · Sans objet » for a stay whose caution is 0, with no action', () => {
  // date-literal-ok: a stay of a ledger fixture, the ledger is not asked about today
  const ledger = buildLedger({ row: { id: 1, kind: 'reservation', platform: 'direct', startDate: '2026-12-01', endDate: '2026-12-03', cautionReceived: 0, cautionReturned: 0 }, cautionAmount: 0 });
  const caution = ledger.rows.find((r) => r.key === 'caution');
  assert.equal(caution.stateLabel, 'Sans objet');
  assert.equal(caution.action, null);
});
