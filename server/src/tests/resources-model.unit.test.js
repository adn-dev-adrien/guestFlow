const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, property, reservation } = require('./testDb');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const resourcesModel = require('../domains/catalogue/models/resourcesModel');

function freshModel() {
  const db = testDb({ plugins: ['hourly-resources'] });
  property(db, { id: 1, name: 'Villa A' });
  property(db, { id: 2, name: 'Villa B' });
  return { model: resourcesModel.create(db), db };
}

test('insert stores applicability + per-property pricing; findById rebuilds propertyIds + pricing', () => {
  const { model } = freshModel();
  const id = model.insert({
    name: 'bain nordique', quantity: 1, price: 30, priceType: 'per_hour',
    propertyIds: [1], propertyPricing: { 1: { price: 25, freeMinutes: 60 } },
  });
  const r = model.findById(id);
  assert.equal(r.name, 'Bain nordique');
  assert.deepEqual(r.propertyIds, [1]);
  assert.equal(r.propertyPricing['1'].price, 25);
  assert.equal(r.propertyPricing['1'].freeMinutes, 60);
});

test('list applies global resources everywhere and scoped resources only to their property', () => {
  const { model } = freshModel();
  model.insert({ name: 'Global', quantity: 5, price: 10 });
  model.insert({ name: 'Scoped to 1', quantity: 5, price: 10, propertyIds: [1] });

  const forP1 = model.list(1).map((r) => r.name).sort();
  const forP2 = model.list(2).map((r) => r.name).sort();
  assert.deepEqual(forP1, ['Global', 'Scoped to 1']);
  assert.deepEqual(forP2, ['Global']);
});

test('effective price uses the per-property override, base otherwise', () => {
  const { model } = freshModel();
  model.insert({ name: 'R', quantity: 1, price: 30, propertyIds: [1, 2], propertyPricing: { 1: { price: 25, freeMinutes: 0 } } });
  const p1 = model.list(1)[0];
  const p2 = model.list(2)[0];
  assert.equal(p1.price, 25); // override
  assert.equal(p1.basePrice, 30);
  assert.equal(p2.price, 30); // base
});

test('availability reflects overlapping reservation_resources', () => {
  const { model, db } = freshModel();
  const id = model.insert({ name: 'R', quantity: 3, price: 10 });
  const resv = reservation(db, { propertyId: 1, startDate: '2099-06-01', endDate: '2099-06-05' });
  insertRow(db, 'reservation_resources', { reservationId: resv, resourceId: id, quantity: 2 });

  const avail = model.availability(1, '2099-06-02', '2099-06-03').find((r) => r.id === id);
  assert.equal(avail.reserved, 2);
  assert.equal(avail.available, 1);
  assert.equal(avail.unavailable, false);
});

test('update replaces applicability + pricing', () => {
  const { model } = freshModel();
  const id = model.insert({ name: 'R', quantity: 1, price: 10, propertyIds: [1], propertyPricing: { 1: { price: 9, freeMinutes: 0 } } });
  model.update(id, { name: 'R', quantity: 1, price: 10, propertyIds: [2], propertyPricing: { 2: { price: 8, freeMinutes: 0 } } });
  const r = model.findById(id);
  assert.deepEqual(r.propertyIds, [2]);
  assert.equal(r.propertyPricing['2'].price, 8);
  assert.equal(r.propertyPricing['1'], undefined);
});

test('getDeleteImpact counts reservations and bookings using the resource', () => {
  const { model, db } = freshModel();
  const id = model.insert({ name: 'R', quantity: 5, price: 10 });
  const resv = reservation(db, { propertyId: 1, startDate: '2099-06-01', endDate: '2099-06-05' });
  insertRow(db, 'reservation_resources', { reservationId: resv, resourceId: id, quantity: 1 });
  insertRow(db, 'resource_bookings', { resourceId: id, propertyId: 1, date: '2099-07-01', startTime: '10:00', endTime: '11:00' });

  const impact = model.getDeleteImpact(id);
  assert.equal(impact.reservationsCount, 1);
  assert.equal(impact.bookingsCount, 1);
  assert.equal(model.getDeleteImpact(9999), null);
});

// Baby-bed availability (specs/linen/bed-config-in-linen-card.md §10 follow-up #6) — the "Lit bébé"
// resource quantity minus the baby beds already taken by OVERLAPPING reservations. This is the
// logic behind the reservation form's "Dispo restante" + the max on the Lits bébé input: once
// other reservations have booked all the baby beds for the dates, none are available here.
function seedBabyBed(db, quantity) {
  insertRow(db, 'resources', { name: 'Lit bébé', quantity, price: 0 });
}
function addReservation(db, { propertyId = 1, startDate, endDate, babyBeds }) {
  return reservation(db, { kind: 'reservation', propertyId, startDate, endDate, babyBeds });
}

test('baby-bed availability: all free when nothing is reserved', () => {
  const { model, db } = freshModel();
  seedBabyBed(db, 2);
  const a = model.getBabyBedAvailability(1, '2026-07-10', '2026-07-13', null);
  assert.deepEqual(a, { totalQuantity: 2, reserved: 0, available: 2 });
});

test('baby-bed availability: an overlapping reservation consumes beds (all taken → 0 available)', () => {
  const { model, db } = freshModel();
  seedBabyBed(db, 2);
  addReservation(db, { startDate: '2026-07-11', endDate: '2026-07-14', babyBeds: 2 });
  const a = model.getBabyBedAvailability(1, '2026-07-10', '2026-07-13', null);
  assert.equal(a.totalQuantity, 2);
  assert.equal(a.reserved, 2);
  assert.equal(a.available, 0); // user's case: no baby bed left for this reservation
});

test('baby-bed availability: a non-overlapping reservation does NOT consume beds', () => {
  const { model, db } = freshModel();
  seedBabyBed(db, 1);
  // Ends exactly when ours starts (half-open) → no overlap.
  addReservation(db, { startDate: '2026-07-01', endDate: '2026-07-10', babyBeds: 1 });
  const a = model.getBabyBedAvailability(1, '2026-07-10', '2026-07-13', null);
  assert.equal(a.available, 1);
});

test('baby-bed availability: excludeReservationId ignores the current reservation (editing)', () => {
  const { model, db } = freshModel();
  seedBabyBed(db, 1);
  const id = addReservation(db, { startDate: '2026-07-10', endDate: '2026-07-13', babyBeds: 1 });
  // Without excluding, the reservation counts itself → 0 left; excluding it frees the bed.
  assert.equal(model.getBabyBedAvailability(1, '2026-07-10', '2026-07-13', null).available, 0);
  assert.equal(model.getBabyBedAvailability(1, '2026-07-10', '2026-07-13', id).available, 1);
});
