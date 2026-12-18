// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the privatization fee option and the bed counts of a composed stay are
// written through SDK services: the same rows and columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../../sdk');
const { ensureFeeOption, FEE_TAG, FEE_TITLE } = require('../feeOption');
const { testDb, reservation } = require('../../../tests/testDb');

function database() {
  const db = testDb();
  reservation(db, { id: 1, doubleBeds: 0, singleBeds: 0 });
  return db;
}

test('rule 7: ensureFeeOption creates the tagged per-night option once', () => {
  const db = database();
  const id = ensureFeeOption(db);
  assert.equal(ensureFeeOption(db), id);
  assert.deepEqual(db.prepare('SELECT title, priceType, price, autoOptionType FROM options').all(), [{ title: FEE_TITLE, priceType: 'per_night', price: 0, autoOptionType: FEE_TAG }]);
});

test('rule 7: setBedCounts writes both counts, and a rollback of the caller takes them back', () => {
  const db = database();
  db.transaction(() => sdk.core.reservations.setBedCounts(db, 1, { doubleBeds: 3, singleBeds: 2 }))();
  assert.deepEqual(db.prepare('SELECT doubleBeds, singleBeds FROM reservations WHERE id = 1').get(), { doubleBeds: 3, singleBeds: 2 });
  assert.throws(() => db.transaction(() => {
    sdk.core.reservations.setBedCounts(db, 1, { doubleBeds: 9, singleBeds: 9 });
    throw new Error('refused');
  })(), /refused/);
  assert.deepEqual(db.prepare('SELECT doubleBeds, singleBeds FROM reservations WHERE id = 1').get(), { doubleBeds: 3, singleBeds: 2 });
});
