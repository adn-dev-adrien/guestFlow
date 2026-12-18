const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../domains/catalogue/models/optionsModel');

// specs/options/option-property-scope.md §3.3 — the public per-property options endpoint returns ONLY the
// options EXPLICITLY linked to that property. The legacy « no link = global (everywhere) » rule is
// removed: an option with no property_options row is available NOWHERE. « Tous les logements » is now
// encoded as a link to every property.

const { testDb, insertRow, property, option } = require('./testDb');

function freshDb() {
  const db = testDb();
  property(db, { id: 10 });
  property(db, { id: 20 });
  // [1] linked to property 10 ; [2] « Tous » (linked to 10 AND 20) ; [3] linked to 20 ; [4] « Aucun » (no link).
  option(db, { id: 1, title: 'Ménage', priceType: 'per_stay', price: 40 });
  option(db, { id: 2, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 9 });
  option(db, { id: 3, title: 'Spa privatif', priceType: 'per_stay', price: 80 });
  option(db, { id: 4, title: 'Linge de toilette', priceType: 'per_person', price: 5 });
  [[10, 1], [10, 2], [20, 2], [20, 3]].forEach(([propertyId, optionId]) => insertRow(db, 'property_options', { propertyId, optionId }));
  return db;
}

test('listForProperty returns ONLY the options linked to that property, sorted by title', () => {
  const model = buildModel(freshDb());
  // property 10 → its own (Ménage) + the « Tous » option (Petit déjeuner); NOT Spa (prop 20 only).
  assert.deepEqual(model.listForProperty(10).map((o) => o.title), ['Ménage', 'Petit déjeuner']);
});

test('a different property gets ITS links (no cross-property leak)', () => {
  const model = buildModel(freshDb());
  assert.deepEqual(model.listForProperty(20).map((o) => o.title).sort(), ['Petit déjeuner', 'Spa privatif']);
  assert.ok(!model.listForProperty(20).some((o) => o.title === 'Ménage'), "property 10's option must not leak");
});

test('an unlinked option (« Aucun ») is available for NO property', () => {
  const model = buildModel(freshDb());
  for (const pid of [10, 20, 999]) {
    assert.ok(!model.listForProperty(pid).some((o) => o.title === 'Linge de toilette'), `Linge de toilette must not appear for ${pid}`);
  }
});

test('a property with no links sees no options', () => {
  const model = buildModel(freshDb());
  assert.deepEqual(model.listForProperty(999).map((o) => o.title), []);
});

test('base price is returned as-is for a linked option', () => {
  const model = buildModel(freshDb());
  const breakfast = model.listForProperty(10).find((o) => o.title === 'Petit déjeuner');
  assert.equal(breakfast.price, 9);
});
