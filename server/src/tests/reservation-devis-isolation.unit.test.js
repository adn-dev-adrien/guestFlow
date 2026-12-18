const test = require('node:test');
const assert = require('node:assert/strict');

const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { testDb, insertRow, property, client, reservation } = require('./testDb');

// Anti-overbooking regression guard for the devis↔reservation fusion: a devis (kind='devis') must NEVER
// be seen by the reservation-side reads — list, occupancy, resource-reserved, baby-bed availability —
// otherwise a tentative quote would block real bookings.
function fresh() {
  const db = testDb();
  property(db, { id: 1, name: 'Gite' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  insertRow(db, 'resources', { id: 5, name: 'Vélo', quantity: 10 });
  insertRow(db, 'resources', { id: 9, name: 'Lit bébé', quantity: 2 });

  // A real reservation and a devis on the SAME overlapping dates, both using a bike + a baby bed.
  const dates = { propertyId: 1, clientId: 1, startDate: '2026-07-10', endDate: '2026-07-13', babyBeds: 1 };
  const resa = reservation(db, { kind: 'reservation', ...dates });
  const devis = reservation(db, { kind: 'devis', ...dates });
  insertRow(db, 'reservation_resources', { reservationId: resa, resourceId: 5, quantity: 1, totalPrice: 20 });
  insertRow(db, 'reservation_resources', { reservationId: devis, resourceId: 5, quantity: 2, totalPrice: 40 });
  return { db, model: reservationsModel.create(db), resa, devis };
}

test('list() returns reservations only — never a devis', () => {
  const { model, resa } = fresh();
  const rows = model.list({});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, resa);
  assert.equal(rows[0].kind, 'reservation');
});

test('getOccupiedReservations ignores devis (a devis never blocks a date)', () => {
  const { model, resa } = fresh();
  const occupied = model.getOccupiedReservations(1, '2026-07-09', '2026-07-14');
  assert.equal(occupied.length, 1);
  assert.equal(occupied[0].id, resa);
});

test('getResourceReservedQuantity counts the reservation only, not the devis', () => {
  const { model } = fresh();
  // resa books 1 bike, devis "books" 2 — only the reservation's 1 must count.
  assert.equal(model.getResourceReservedQuantity(5, '2026-07-09', '2026-07-14'), 1);
});

test('getBabyBedAvailability does not count the devis baby bed', () => {
  const { model } = fresh();
  // 2 baby beds total; the reservation uses 1, the devis must not consume one → 1 left.
  assert.equal(model.getBabyBedAvailability(1, '2026-07-10', '2026-07-13'), 1);
});
