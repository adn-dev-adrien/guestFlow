// specs/planning/planning-two-views.md rule 12 — the planning's property filter on the hourly-resource cards and booking events.
const test = require('node:test');
const assert = require('node:assert/strict');
const { propertyOf, keepProperty } = require('../planningPropertyFilter');

const items = [{ id: 1, propertyId: 10 }, { id: 2, propertyId: 20 }, { id: 3, propertyId: null }, { id: 4 }];

test('propertyOf reads a positive whole `propertyId`, anything else means no filter', () => {
  assert.equal(propertyOf({ query: { propertyId: '10' } }), 10);
  for (const bad of [undefined, '', '0', '-1', 'x', '1.5']) assert.equal(propertyOf({ query: { propertyId: bad } }), null);
});

test('keepProperty drops the other property and keeps the items with none', () => {
  assert.deepEqual(keepProperty(items, 10).map((i) => i.id), [1, 3, 4]);
  assert.equal(keepProperty(items, null), items);
});
