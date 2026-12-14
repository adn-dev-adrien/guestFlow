// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the recipe's links on `properties` and `pricing_rules` are written through
// SDK services of the catalogue: the same columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const sdk = require('../../sdk');

function database() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE properties (id INTEGER PRIMARY KEY, tariffRecipeId TEXT NOT NULL DEFAULT '', tariffRecipeVersion TEXT NOT NULL DEFAULT '', platformCleaningFees TEXT NOT NULL DEFAULT '[]',
      extraGuestPriceUnit TEXT, basePriceIncludedGuests INTEGER, updatedAt TEXT);
    INSERT INTO properties VALUES (1, 'r', '3', '[{"a":1}]', 'per_stay', 2, '2026-01-01 00:00:00'), (2, 'r', '3', '[]', 'per_stay', 2, '2026-01-01 00:00:00'); -- date-literal-ok: fixture data written and read back, never compared with today
    CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER, seasonKey TEXT, dateRanges TEXT, startDate TEXT, endDate TEXT);
    INSERT INTO pricing_rules VALUES (10, 1, 'HIGH', '[["2026-07-01","2026-08-31"]]', '2026-07-01', '2026-08-31'), (11, 2, 'LOW', '[["2026-01-01","2026-02-01"]]', '2026-01-01', '2026-02-01'); -- date-literal-ok: fixture data written and read back, never compared with today
  `);
  return db;
}

test('rule 7: resetTariffRecipeLinks detaches every property from its recipe and clears the recipe keys of the seasons', () => {
  const db = database();
  sdk.core.catalogue.resetTariffRecipeLinks(db);
  assert.deepEqual(db.prepare('SELECT tariffRecipeId, tariffRecipeVersion, platformCleaningFees FROM properties ORDER BY id').all(),
    [{ tariffRecipeId: '', tariffRecipeVersion: '', platformCleaningFees: '[]' }, { tariffRecipeId: '', tariffRecipeVersion: '', platformCleaningFees: '[]' }]);
  assert.deepEqual(db.prepare('SELECT seasonKey FROM pricing_rules ORDER BY id').all(), [{ seasonKey: null }, { seasonKey: null }]);
});

test('rule 7: setExtraGuestConfig writes only the fields it is given, clamps the count and normalises the unit', () => {
  const db = database();
  sdk.core.catalogue.setExtraGuestConfig(db, 1, { unit: 'per_night' });
  assert.deepEqual(db.prepare('SELECT extraGuestPriceUnit, basePriceIncludedGuests FROM properties WHERE id = 1').get(), { extraGuestPriceUnit: 'per_night', basePriceIncludedGuests: 2 });
  sdk.core.catalogue.setExtraGuestConfig(db, 1, { unit: 'whatever', includedGuests: -4 });
  assert.deepEqual(db.prepare('SELECT extraGuestPriceUnit, basePriceIncludedGuests FROM properties WHERE id = 1').get(), { extraGuestPriceUnit: 'per_stay', basePriceIncludedGuests: 0 });
  assert.notEqual(db.prepare('SELECT updatedAt FROM properties WHERE id = 1').get().updatedAt, '2026-01-01 00:00:00'); // date-literal-ok: fixture data written and read back, never compared with today
  assert.equal(db.prepare('SELECT updatedAt FROM properties WHERE id = 2').get().updatedAt, '2026-01-01 00:00:00'); // date-literal-ok: fixture data written and read back, never compared with today
});

test('rule 7: clearSeasonRanges empties the ranges of one season of one property, and rolls back with the caller', () => {
  const db = database();
  assert.throws(() => db.transaction(() => {
    sdk.core.catalogue.clearSeasonRanges(db, 1, 10);
    throw new Error('refused');
  })(), /refused/);
  assert.equal(db.prepare('SELECT dateRanges FROM pricing_rules WHERE id = 10').get().dateRanges, '[["2026-07-01","2026-08-31"]]'); // date-literal-ok: fixture data written and read back, never compared with today
  sdk.core.catalogue.clearSeasonRanges(db, 1, 10);
  assert.deepEqual(db.prepare('SELECT dateRanges, startDate, endDate FROM pricing_rules WHERE id = 10').get(), { dateRanges: '[]', startDate: null, endDate: null });
  sdk.core.catalogue.clearSeasonRanges(db, 1, 11);
  assert.equal(db.prepare('SELECT dateRanges FROM pricing_rules WHERE id = 11').get().dateRanges, '[["2026-01-01","2026-02-01"]]', 'a season of another property is not touched'); // date-literal-ok: fixture data written and read back, never compared with today
});
