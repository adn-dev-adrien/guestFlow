// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the privatization fee option and the bed counts of a composed stay are
// written through SDK services: the same rows and columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sdk = require('../../sdk');
const { ensureFeeOption, FEE_TAG, FEE_TITLE } = require('../feeOption');
const { shimReadViews } = require('../../../tests/readViewsFixture');

function database() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, priceType TEXT, price REAL NOT NULL DEFAULT 0, autoOptionType TEXT, archivedAt TEXT);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, doubleBeds INTEGER, singleBeds INTEGER);
    INSERT INTO reservations VALUES (1, 0, 0);
  `);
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
