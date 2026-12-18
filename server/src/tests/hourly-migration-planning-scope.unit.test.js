// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 4 — the migration that makes every price explicit drops a per-lodging price only on an hourly resource of the planning:
// a per_hour resource with no planning card keeps its per-lodging prices.
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { explicitHourlyRates } = optionalPlugin(() => require('../plugins/hourly-resources/migrations'));
const { testDb, insertRow, property } = require('./testDb');

test('a per-lodging price survives on a per_hour resource without a planning card, and is dropped (and logged) on one with', { skip: skipWithout(['hourly-resources']) }, (t) => {
  const db = testDb();
  property(db, { id: 1, name: 'Estiva' });
  insertRow(db, 'resources', { id: 1, name: 'Bain', price: 40, priceType: 'per_hour', showsPlanningCard: 1 });
  insertRow(db, 'resources', { id: 2, name: 'Location de vélo', price: 12, priceType: 'per_hour', showsPlanningCard: 0 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 1, price: 30, freeMinutes: 60 });
  insertRow(db, 'property_resource_prices', { propertyId: 1, resourceId: 2, price: 9, freeMinutes: 0 });
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(String(line)));
  explicitHourlyRates(db);
  assert.equal(db.prepare('SELECT price FROM property_resource_prices WHERE resourceId = 1').get().price, null);
  assert.equal(db.prepare('SELECT price FROM property_resource_prices WHERE resourceId = 2').get().price, 9);
  assert.equal(lines.filter((line) => /lodging/.test(line)).length, 1);
  assert.match(lines.find((line) => /lodging/.test(line)), /"Bain"/);
});
