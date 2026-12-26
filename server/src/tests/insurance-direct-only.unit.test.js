// specs/payments/cancellation-insurance.md rule 29 (loop dec3 insurance-4) — while a processor is live, the insurance line cannot be added to a platform stay:
// it would be billed and never subscribed. A platform stay that already carries it, and every direct stay, are left alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, property, client, option } = require('./testDb');
const insuranceOffer = require('../domains/reservations/utils/insuranceOffer');

function seed() {
  const db = testDb();
  property(db, { id: 1, name: 'Lodge' });
  client(db, { id: 1, firstName: 'J', lastName: 'D' });
  option(db, { id: 10, title: 'Assurance annulation', priceType: 'percent_of_stay', price: 4, isCancellationInsurance: 1 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  return db;
}
const gate = (db, platform, bookingId = 0) => insuranceOffer.gateSelection({
  db, bookingId, selectedOptions: [{ optionId: 10, quantity: 1 }], lockedOptionLines: [], platform, offered: true,
});

test('rule 29 — a platform stay cannot gain the line while a processor is live; direct can', () => {
  const db = seed();
  assert.equal(gate(db, 'booking').error.code, 'INSURANCE_DIRECT_ONLY');
  assert.equal(gate(db, 'booking').error.status, 422);
  assert.equal(gate(db, 'direct').error, undefined);
  assert.equal(gate(db, undefined).error, undefined);
  db.close();
});

test('rule 29 — a platform stay that already carries the line keeps it', () => {
  const db = seed();
  const id = insertRow(db, 'reservations', { kind: 'reservation', propertyId: 1, clientId: 1, startDate: '2027-07-01', endDate: '2027-07-03', platform: 'booking' }); // date-literal-ok: fixed input of a pure function.
  insertRow(db, 'reservation_options', { reservationId: id, optionId: 10, quantity: 1, unitPrice: 5, billedUnits: 1, priceType: 'per_stay', totalPrice: 5, offered: 0 });
  assert.equal(gate(db, 'booking', id).error, undefined);
  db.close();
});
