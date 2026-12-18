// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the bank reconciliation puts a platform payout back, and the erasure resets
// its legacy `app_settings` columns, through SDK services: the same columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const { testDb, reservation } = require('../../../tests/testDb');
const sdk = require('../../sdk');
const { KEYS } = require('../settingsStore');
const { copySettingsFromAppSettings, resetLegacyColumns } = require('../migrations');

function database() {
  const db = testDb();
  reservation(db, { id: 1, platformPayoutAmount: 100, platformCommissionAmount: 15, updatedAt: '2026-01-01 00:00:00' }); // date-literal-ok: fixture data written and read back, never compared with today
  return db;
}

// legacy schema: the erasure and the copy migration work on the legacy `app_settings` columns, which the real table no longer carries in full (`qontoOrganizationSlug` is gone)
function legacyDatabase() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, ${KEYS.map((k) => `${k} TEXT`).join(', ')});
    INSERT INTO app_settings (id, ${KEYS.join(', ')}) VALUES (1, ${KEYS.map(() => "'x'").join(', ')});
    CREATE TABLE plugin_settings (plugin_id TEXT, key TEXT, value TEXT, PRIMARY KEY (plugin_id, key));
  `);
  return db;
}

test('rule 7: setPlatformPayout sets the payout and the commission and stamps updatedAt', () => {
  const db = database();
  sdk.core.reservations.setPlatformPayout(db, 1, 80, 12.5);
  const row = db.prepare('SELECT platformPayoutAmount, platformCommissionAmount, updatedAt FROM reservations WHERE id = 1').get();
  assert.equal(row.platformPayoutAmount, 80);
  assert.equal(row.platformCommissionAmount, 12.5);
  assert.notEqual(row.updatedAt, '2026-01-01 00:00:00'); // date-literal-ok: fixture data written and read back, never compared with today
});

test('rule 7: setPlatformPayout is undone by the caller\'s rollback', () => {
  const db = database();
  assert.throws(() => db.transaction(() => {
    sdk.core.reservations.setPlatformPayout(db, 1, 1, 1);
    throw new Error('refused');
  })(), /refused/);
  assert.equal(db.prepare('SELECT platformPayoutAmount FROM reservations WHERE id = 1').get().platformPayoutAmount, 100);
});

test('rule 7: the copy migration reads the legacy columns, the erasure blanks every one of them through the core', () => {
  const db = legacyDatabase();
  copySettingsFromAppSettings(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM plugin_settings WHERE plugin_id = 'online-payment'").get().n, KEYS.length);
  resetLegacyColumns(db);
  const row = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
  KEYS.forEach((key) => assert.equal(row[key], '', key));
});
