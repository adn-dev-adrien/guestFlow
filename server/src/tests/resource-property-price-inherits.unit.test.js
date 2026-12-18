// specs/options/options-resources-ux.md rule 28 — a resource's property line with no price of its own (a free first
// hour only) is stored as NULL and inherits the base price; the migration that allows it keeps every row.
const test = require('node:test');
const assert = require('node:assert/strict');

const resourcesModel = require('../domains/catalogue/models/resourcesModel');
const { testDb, property } = require('./testDb');

function legacyDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Granja' });
  property(db, { id: 2, name: 'Estiva' });
  return db;
}

function freshModel() {
  const db = legacyDb();
  return { db, model: resourcesModel.create(db) };
}

const bath = (over = {}) => ({
  name: 'Bain', quantity: 1, price: 30, priceType: 'per_hour', propertyIds: [1, 2], ...over,
});




test('rule 28: a blank price with a free hour is stored NULL, and a reload reads it back as no price', () => {
  const { db, model } = freshModel();
  const id = model.insert(bath({ propertyPricing: { 1: { price: null, freeMinutes: 60 }, 2: { price: '', freeMinutes: 0 } } }));
  assert.deepEqual(db.prepare('SELECT propertyId, price, freeMinutes FROM property_resource_prices WHERE resourceId = ?').all(id),
    [{ propertyId: 1, price: null, freeMinutes: 60 }]);
  const stored = model.findById(id);
  assert.deepEqual(stored.propertyPricing, { 1: { price: null, freeMinutes: 60 } });
  assert.deepEqual(stored.propertyPrices, {});
});

test('rule 28: a typed 0 is a price (free there), a blank is not', () => {
  const { db, model } = freshModel();
  const id = model.insert(bath({ propertyPricing: { 1: { price: 0, freeMinutes: 0 }, 2: { price: null, freeMinutes: 60 } } }));
  assert.deepEqual(db.prepare('SELECT propertyId, price FROM property_resource_prices WHERE resourceId = ? ORDER BY propertyId').all(id),
    [{ propertyId: 1, price: 0 }, { propertyId: 2, price: null }]);
  assert.equal(model.list(1)[0].price, 0);
  assert.equal(model.list(2)[0].price, 30);
});

test('rule 28: raising the base price moves the lines that inherit it, not the ones with a price', () => {
  const { model } = freshModel();
  const id = model.insert(bath({ propertyPricing: { 1: { price: null, freeMinutes: 60 }, 2: { price: 40, freeMinutes: 60 } } }));
  const raise = () => model.update(id, bath({ price: 35, propertyPricing: model.findById(id).propertyPricing }));
  raise();
  const [granja] = model.list(1);
  const [estiva] = model.list(2);
  assert.equal(granja.price, 35);
  assert.equal(granja.freeMinutes, 60);
  assert.equal(estiva.price, 40);
});

test('rule 28: a negative or non-numeric stored price is still refused by the model', () => {
  const { db, model } = freshModel();
  const id = model.insert(bath({ propertyPricing: { 1: { price: -4, freeMinutes: 0 }, 2: { price: 'x', freeMinutes: 0 } } }));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM property_resource_prices WHERE resourceId = ?').get(id).n, 0);
});
