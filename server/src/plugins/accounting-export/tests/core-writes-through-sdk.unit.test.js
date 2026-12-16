// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the erasure of the accounting export puts the platform accounts and the legacy
// `app_settings` columns back through SDK services; the copy migration lives in the plugin's migrations.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const sdk = require('../../sdk');
const { DEFAULTS, KEYS, PLUGIN_ID } = require('../settings');
const { copySettingsFromAppSettings } = require('../migrations');

function database() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT, commissionAccountNumber TEXT, hasVatOnCommission INTEGER NOT NULL DEFAULT 0, commissionVatRegime TEXT NOT NULL DEFAULT 'no_vat');
    INSERT INTO platforms VALUES (1, 'Booking', '62260000', 1, 'deductible'), (2, 'Airbnb', NULL, 0, 'no_vat');
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, ${KEYS.join(', ')});
    INSERT INTO app_settings (id, ${KEYS.join(', ')}) VALUES (1, ${KEYS.map(() => "'custom'").join(', ')});
    CREATE TABLE plugin_settings (plugin_id TEXT, key TEXT, value TEXT, PRIMARY KEY (plugin_id, key));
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
  const db = database();
  sdk.core.settings.resetLegacyColumns(db, { ...DEFAULTS, notAColumn: 'x' });
  const row = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
  KEYS.forEach((key) => assert.equal(String(row[key]), String(DEFAULTS[key]), key));
});

test('rule 7: the copy migration moved to migrations.js still copies the non-empty legacy values once', () => {
  const db = database();
  copySettingsFromAppSettings(db);
  copySettingsFromAppSettings(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plugin_settings WHERE plugin_id = ?').get(PLUGIN_ID).n, KEYS.length);
});
