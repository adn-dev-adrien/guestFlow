const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// Minimal pricing DB with one per-stay option (price 50) applicable to property 1.
// Base stay = 120/night x 3 nights = 360.
function createDb() {
  const db = testDb();
  insertRow(db, 'properties', { id: 1, name: 'Maison test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  insertRow(db, 'options', { id: 1, title: 'Ménage', priceType: 'per_stay', price: 50 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  // Option 2 mirrors the production breakfast: per_person_per_night, catalog price 8.
  insertRow(db, 'options', { id: 2, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 8 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 2 });
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-13',
  checkInTime: '15:00',
  checkOutTime: '10:00',
  adults: 2,
  children: 0,
  teens: 0,
  selectedResources: [],
  depositPaid: false,
  balancePaid: false,
};

test('quote exposes engineFinalPrice + priceOverridden (no override)', () => {
  const db = createDb();
  const quote = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [{ optionId: 1, quantity: 1 }],
  });
  assert.equal(quote.finalPrice, 410); // 360 + 50
  assert.equal(quote.engineFinalPrice, 410);
  assert.equal(quote.priceOverridden, false);
  db.close();
});

test('manual override sets finalPrice on accommodation; engineFinalPrice keeps the computed value', () => {
  const db = createDb();
  const quote = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    discountPercent: 0,
    customPrice: 300, // override accommodation (was 360)
    selectedOptions: [{ optionId: 1, quantity: 1 }],
  });
  assert.equal(quote.priceOverridden, true);
  assert.equal(quote.finalPrice, 350); // 300 override + 50 option
  assert.equal(quote.engineFinalPrice, 410); // 360 engine accommodation + 50 option
  // VAT base for accommodation must follow the override, not the engine price.
  assert.equal(quote.accommodationAdjustedPrice, 300);
  db.close();
});

test('offered option zeroes the billed total but keeps the real price as originalTotalPrice', () => {
  const db = createDb();
  const quote = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [{ optionId: 1, quantity: 1 }],
    offeredOptionIds: [1],
  });
  const line = quote.optionLines.find((l) => Number(l.optionId) === 1);
  assert.equal(line.offered, true);
  assert.equal(line.totalPrice, 0);
  assert.equal(line.originalTotalPrice, 50);
  assert.equal(quote.finalPrice, 360); // option billed at 0
  db.close();
});

test('un-offering a locked offered line (stored totalPrice=0) restores the real price — the reported bug', () => {
  const db = createDb();
  // Simulate a saved reservation where the option was offered: totalPrice stored as 0,
  // unitPrice kept at the real 50, billedUnits 1, offered flag set.
  const lockedOptionLines = [
    { optionId: 1, quantity: 1, billedUnits: 1, unitPrice: 50, priceType: 'per_stay', totalPrice: 0, offered: 1 },
  ];
  const quote = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [{ optionId: 1, quantity: 1 }],
    offeredOptionIds: [], // user un-offers it (makes it paid again)
    lockedOptionLines,
  });
  const line = quote.optionLines.find((l) => Number(l.optionId) === 1);
  assert.equal(line.offered, false);
  assert.equal(line.totalPrice, 50); // restored, NOT 0
  assert.equal(line.originalTotalPrice, 50);
  assert.equal(quote.finalPrice, 410);
  db.close();
});

test('re-offering a locked offered line keeps it at 0 with the real price recoverable', () => {
  const db = createDb();
  const lockedOptionLines = [
    { optionId: 1, quantity: 1, billedUnits: 1, unitPrice: 50, priceType: 'per_stay', totalPrice: 0, offered: 1 },
  ];
  const quote = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    discountPercent: 0,
    customPrice: '',
    selectedOptions: [{ optionId: 1, quantity: 1 }],
    offeredOptionIds: [1],
    lockedOptionLines,
  });
  const line = quote.optionLines.find((l) => Number(l.optionId) === 1);
  assert.equal(line.offered, true);
  assert.equal(line.totalPrice, 0);
  assert.equal(line.originalTotalPrice, 50);
  db.close();
});

// --- The production regression: an offered line was persisted with its unit price LOST (0). ---
// Without a stored unit price, the old reconstruction gave up and the line stayed at 0 even after
// un-offering. The engine must now fall back to the current catalog price. See
// specs/pricing/pricing-engine-thin-client.md §14.

test('un-offering a locked offered line whose stored unitPrice was lost (0) restores the catalog price — the production bug', () => {
  const db = createDb();
  // Reference: option 2 freshly billed (not offered, no locked snapshot).
  const fresh = calculateReservationQuote({
    ...BASE_INPUTS, db, discountPercent: 0, customPrice: '',
    selectedOptions: [{ optionId: 2, quantity: 1 }],
  });
  const freshLine = fresh.optionLines.find((l) => Number(l.optionId) === 2);
  assert.ok(freshLine.totalPrice > 0); // sanity: catalog price (8 × persons × nights) is non-zero

  // Production corruption: the saved offered line lost its unit price (unitPrice 0); billedUnits kept.
  const lockedOptionLines = [
    { optionId: 2, quantity: 1, billedUnits: freshLine.billedUnits, unitPrice: 0, priceType: 'per_person_per_night', totalPrice: 0, offered: 1 },
  ];
  const quote = calculateReservationQuote({
    ...BASE_INPUTS, db, discountPercent: 0, customPrice: '',
    selectedOptions: [{ optionId: 2, quantity: 1 }],
    offeredOptionIds: [], // user un-offers it
    lockedOptionLines,
  });
  const line = quote.optionLines.find((l) => Number(l.optionId) === 2);
  assert.equal(line.offered, false);
  assert.equal(line.totalPrice, freshLine.totalPrice); // restored from catalog, NOT 0
  assert.ok(line.totalPrice > 0);
  db.close();
});

test('a still-offered locked line with lost unitPrice exposes the catalog price as originalTotalPrice (recoverable)', () => {
  const db = createDb();
  const fresh = calculateReservationQuote({
    ...BASE_INPUTS, db, discountPercent: 0, customPrice: '',
    selectedOptions: [{ optionId: 2, quantity: 1 }],
  });
  const freshLine = fresh.optionLines.find((l) => Number(l.optionId) === 2);
  const lockedOptionLines = [
    { optionId: 2, quantity: 1, billedUnits: freshLine.billedUnits, unitPrice: 0, priceType: 'per_person_per_night', totalPrice: 0, offered: 1 },
  ];
  const quote = calculateReservationQuote({
    ...BASE_INPUTS, db, discountPercent: 0, customPrice: '',
    selectedOptions: [{ optionId: 2, quantity: 1 }],
    offeredOptionIds: [2], // stays offered
    lockedOptionLines,
  });
  const line = quote.optionLines.find((l) => Number(l.optionId) === 2);
  assert.equal(line.offered, true);
  assert.equal(line.totalPrice, 0);
  assert.equal(line.originalTotalPrice, freshLine.totalPrice); // real price recovered for the strikethrough
  db.close();
});
