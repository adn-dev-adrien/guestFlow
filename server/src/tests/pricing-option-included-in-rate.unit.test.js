const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// specs/options/per-property-default-options.md — an option that is a property DEFAULT configured « offered »
// (`property_option_defaults.offered = 1`) is INCLUDED in the night rate. The engine tags its line
// `includedInRate` so the fiche summary shows « Comprise » at 0 € instead of « Offert ».

function createDb({ defaultOffered } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'options', { id: 10, title: 'Petit-déjeuner', priceType: 'per_stay', price: 25 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 10 });
  if (defaultOffered !== undefined) {
    insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 10, offered: defaultOffered ? 1 : 0 });
  }
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const optLine = (q) => q.optionLines.find((l) => l.optionId === 10);

test('property-default option offered → the offered line is tagged includedInRate at 0 €', () => {
  const db = createDb({ defaultOffered: true });
  const q = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [{ optionId: 10, quantity: 1, offered: 1 }],
    offeredOptionIds: [10],
  });
  const line = optLine(q);
  assert.equal(line.includedInRate, true);
  assert.equal(line.offered, true);
  assert.equal(line.totalPrice, 0);
  db.close();
});

test('a manually-offered option that is NOT a default-offered → NOT includedInRate (geste commercial)', () => {
  const db = createDb({ defaultOffered: false }); // default exists but not offered
  const q = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [{ optionId: 10, quantity: 1, offered: 1 }],
    offeredOptionIds: [10],
  });
  const line = optLine(q);
  assert.notEqual(line.includedInRate, true);
  assert.equal(line.offered, true);
  db.close();
});

test('no property default at all → manually-offered option is not includedInRate', () => {
  const db = createDb(); // no property_option_defaults row
  const q = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [{ optionId: 10, quantity: 1, offered: 1 }],
    offeredOptionIds: [10],
  });
  assert.notEqual(optLine(q).includedInRate, true);
  db.close();
});

test('a default-offered option that the operator un-offers (charges) → NOT includedInRate, real price', () => {
  const db = createDb({ defaultOffered: true });
  const q = calculateReservationQuote({
    ...BASE, db,
    selectedOptions: [{ optionId: 10, quantity: 1, offered: 0 }],
    offeredOptionIds: [],
  });
  const line = optLine(q);
  assert.notEqual(line.includedInRate, true);
  assert.equal(line.offered, false);
  assert.equal(line.totalPrice, 25);
  db.close();
});
