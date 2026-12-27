// The `properties` list beside the keys — contract v4, specs/guest-app/gate-access-sowel-connector.md §3.1 rule 4c.
// The plugin learns from the keys only the properties with a stay in sight: the list keeps the others known to Sowel.

const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, addStay } = require('./gateKeysFixtures');
const { buildKeyList } = require('../keys');

// date-literal-ok: the properties list never depends on the clock
const NOW = new Date('2026-09-27T18:00:00.000Z');

// specs/guest-app/gate-access-sowel-connector.md §3.1 rule 4c — every property, with or without a stay in the week.
test('the list names every property, ordered by id, even one with no stay in sight', () => {
  const { db, model } = freshDb();
  db.prepare("INSERT INTO properties (id, name) VALUES (3, 'Estiva')").run();
  addStay(db, { propertyId: 2 });
  const list = buildKeyList(model, NOW);
  assert.equal(list.keys.length, 1);
  assert.deepEqual(list.properties, [
    { propertyId: 1, propertyName: 'Gîte' },
    { propertyId: 2, propertyName: 'Lodge' },
    { propertyId: 3, propertyName: 'Estiva' },
  ]);
});

// specs/guest-app/gate-access-sowel-connector.md §3.1 rule 4c — an empty catalogue gives an empty list, never an absent one.
test('an empty catalogue gives an empty list', () => {
  const { db, model } = freshDb();
  db.exec('DELETE FROM properties');
  assert.deepEqual(buildKeyList(model, NOW).properties, []);
});
