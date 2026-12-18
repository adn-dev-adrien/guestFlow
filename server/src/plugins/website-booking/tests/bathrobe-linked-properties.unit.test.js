const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, property, option } = require('../../../tests/testDb');

// specs/linen/bathrobe-stay-option.md rules 3, 20 — the bathrobe is a catalogue article like any other: offered on the
// properties it is linked to, at the property's price, and nowhere else (the shop's projection: guest-app-shop-counts.unit.test.js;
// the lodging tunnel leaves it out: public-option-counts.unit.test.js).
const { buildModel } = require('../../../domains/catalogue/models/optionsModel');
const { toPublicOption } = require('../publicProjections');

function bathrobeCatalogue() {
  const db = testDb();
  const propertyId = property(db, { id: 10 });
  const optionId = option(db, { id: 36, title: 'Peignoir', priceType: 'per_stay', price: 8, optionProgressiveTiers: '[]', autoOptionType: 'bathrobe', countsAsBathrobe: 1 });
  insertRow(db, 'property_options', { propertyId, optionId });
  insertRow(db, 'property_option_prices', { propertyId, optionId, price: 5 });
  return buildModel(db);
}

test('rule 3: a linked property offers the bathrobe, another one does not', () => {
  const model = bathrobeCatalogue();
  assert.deepEqual(model.listForProperty(10).map((o) => o.title), ['Peignoir']);
  assert.deepEqual(model.listForProperty(20), []);
});

test('rule 20: the site projects it at the property price, with no internal field', () => {
  const [row] = bathrobeCatalogue().listForProperty(10);
  const shown = toPublicOption(row);
  assert.equal(shown.title, 'Peignoir');
  assert.equal(shown.price, 5);
  assert.equal('countsAsBathrobe' in shown, false);
});
