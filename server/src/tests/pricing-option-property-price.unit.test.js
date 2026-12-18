const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow, property } = require('./testDb');

// specs/options/per-property-option-prices.md — the pricing engine must price a selected option at its
// EFFECTIVE per-property price: the property_option_prices override when present, else the base
// price. An explicit override of 0 is a real free line.

function createDb({ override } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Logement' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'options', { id: 10, title: 'Ménage', priceType: 'per_stay', price: 40 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  if (override !== undefined) {
    insertRow(db, 'property_option_prices', { propertyId: 1, optionId: 10, price: override });
  }
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12', // 2 × 100 = 200
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
  selectedOptions: [{ optionId: 10, quantity: 1 }],
};

test('no override → option priced at its base price (regression guard)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db });
  assert.equal(q.optionLines.find((l) => l.optionId === 10).totalPrice, 40);
  assert.equal(q.finalPrice, 240); // 200 + 40
  db.close();
});

test('per-property override → option priced at the override, not the base', () => {
  const db = createDb({ override: 60 });
  const q = calculateReservationQuote({ ...BASE, db });
  assert.equal(q.optionLines.find((l) => l.optionId === 10).totalPrice, 60, 'uses the 60 € override');
  assert.equal(q.finalPrice, 260); // 200 + 60
  db.close();
});

test('explicit override of 0 → the option is free for this property', () => {
  const db = createDb({ override: 0 });
  const q = calculateReservationQuote({ ...BASE, db });
  assert.equal(q.optionLines.find((l) => l.optionId === 10).totalPrice, 0);
  assert.equal(q.finalPrice, 200);
  db.close();
});

test('an option NOT linked to the property is not applied (specs/options/option-property-scope.md §3.3)', () => {
  const db = createDb();
  // Re-point option 10's only link to a different property → it's available nowhere on property 1.
  db.prepare('DELETE FROM property_options WHERE optionId = 10').run();
  property(db, { id: 2 });
  insertRow(db, 'property_options', { propertyId: 2, optionId: 10 });
  const q = calculateReservationQuote({ ...BASE, db }); // BASE is propertyId 1, selects option 10
  assert.equal(q.optionLines.find((l) => l.optionId === 10), undefined, 'unlinked option dropped');
  assert.equal(q.finalPrice, 200, 'accommodation only, no option');
  db.close();
});
