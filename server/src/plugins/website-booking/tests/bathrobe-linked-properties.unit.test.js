const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

// specs/linen/bathrobe-stay-option.md rules 3, 20 — the bathrobe is a catalogue article like any other: the site and the guest-app shop show it on the
// properties it is linked to, at the property's price, and nowhere else.
const { buildModel } = require('../../../models/optionsModel');
const { toPublicOption } = require('../publicProjections');
const { sellabilityOf } = require('../../guest-app/sellable');

function bathrobeCatalogue() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, priceType TEXT, price REAL, optionProgressiveTiers TEXT, autoOptionType TEXT, countsAsBathrobe INTEGER DEFAULT 0);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE property_option_prices (propertyId INTEGER, optionId INTEGER, price REAL);
    INSERT INTO options VALUES (36, 'Peignoir', 'per_stay', 8, '[]', 'bathrobe', 1);
    INSERT INTO property_options VALUES (10, 36);
    INSERT INTO property_option_prices VALUES (10, 36, 5);
  `);
  return buildModel(db);
}

test('rule 3: a linked property offers the bathrobe, another one does not', () => {
  const model = bathrobeCatalogue();
  assert.deepEqual(model.listForProperty(10).map((o) => o.title), ['Peignoir']);
  assert.deepEqual(model.listForProperty(20), []);
});

test('rule 20: the site projects it at the property price, and the shop may sell it', () => {
  const [row] = bathrobeCatalogue().listForProperty(10);
  const shown = toPublicOption(row);
  assert.equal(shown.title, 'Peignoir');
  assert.equal(shown.price, 5);
  assert.equal('countsAsBathrobe' in shown, false);
  assert.deepEqual(sellabilityOf('option', row), { ok: true, reason: null });
});
