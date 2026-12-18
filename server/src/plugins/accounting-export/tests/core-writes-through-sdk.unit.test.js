// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the erasure of the accounting export puts the platform accounts back through an SDK service, and the SDK service that resets the legacy columns still skips a column the table lacks.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { testDb, insertRow } = require('../../../tests/testDb');
const sdk = require('../../sdk');
const { DEFAULTS, KEYS } = require('../settings');

// The platforms the first test reads, on the real schema.
function database() {
  const db = testDb();
  insertRow(db, 'platforms', { id: 1, name: 'Booking', commissionAccountNumber: '62260000', hasVatOnCommission: 1, commissionVatRegime: 'deductible' });
  insertRow(db, 'platforms', { id: 2, name: 'Airbnb', commissionAccountNumber: null, hasVatOnCommission: 0, commissionVatRegime: 'no_vat' });
  return db;
}

function legacySettingsDatabase() {
  const db = new Database(':memory:');
  // legacy schema: the accounting settings columns left `app_settings`; this test proves the reset skips a column the table lacks, so it needs a table that still holds them.
  db.exec(`
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, ${KEYS.join(', ')});
    INSERT INTO app_settings (id, ${KEYS.join(', ')}) VALUES (1, ${KEYS.map(() => "'custom'").join(', ')});
  `);
  return db;
}

test('rule 7: clearCommissionAccounting empties the commission account, the VAT box and the regime of every platform', () => {
  const db = database();
  sdk.core.platforms.clearCommissionAccounting(db);
  assert.deepEqual(db.prepare('SELECT commissionAccountNumber, hasVatOnCommission, commissionVatRegime FROM platforms ORDER BY id').all(),
    [{ commissionAccountNumber: null, hasVatOnCommission: 0, commissionVatRegime: 'no_vat' }, { commissionAccountNumber: null, hasVatOnCommission: 0, commissionVatRegime: 'no_vat' }]);
});

test('rule 7: the legacy columns go back to the shipped defaults through the core, a column the table lacks is skipped', () => {
  const db = legacySettingsDatabase();
  sdk.core.settings.resetLegacyColumns(db, { ...DEFAULTS, notAColumn: 'x' });
  const row = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
  KEYS.forEach((key) => assert.equal(String(row[key]), String(DEFAULTS[key]), key));
});

