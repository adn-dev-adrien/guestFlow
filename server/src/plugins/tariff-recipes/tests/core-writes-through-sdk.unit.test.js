// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the recipe's links on `properties` and `pricing_rules` are written through
// SDK services of the catalogue: the same columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('../../../tests/testDb');
const sdk = require('../../sdk');

function database() {
  const db = testDb();
  const fixture = { tariffRecipeId: 'r', tariffRecipeVersion: '3', extraGuestPriceUnit: 'per_stay', basePriceIncludedGuests: 2, updatedAt: '2026-01-01 00:00:00' }; // date-literal-ok: fixture data written and read back, never compared with today
  insertRow(db, 'properties', { id: 1, name: 'Un', ...fixture, platformCleaningFees: '[{"a":1}]' });
  insertRow(db, 'properties', { id: 2, name: 'Deux', ...fixture, platformCleaningFees: '[]' });
  insertRow(db, 'pricing_rules', { id: 10, propertyId: 1, seasonKey: 'HIGH', dateRanges: '[["2026-07-01","2026-08-31"]]', startDate: '2026-07-01', endDate: '2026-08-31' }); // date-literal-ok: fixture data written and read back, never compared with today
  insertRow(db, 'pricing_rules', { id: 11, propertyId: 2, seasonKey: 'LOW', dateRanges: '[["2026-01-01","2026-02-01"]]', startDate: '2026-01-01', endDate: '2026-02-01' }); // date-literal-ok: fixture data written and read back, never compared with today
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
