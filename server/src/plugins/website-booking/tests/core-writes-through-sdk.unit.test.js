// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — the website-booking plugin writes the origin and the attribution of a
// quote, and resets its legacy `app_settings` columns, through SDK services: the same columns the raw SQL wrote, in the caller's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const sdk = require('../../sdk');
const { copyFromAppSettings, resetLegacyColumns } = require('../migrations');

function database() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, requestOrigin TEXT, publicToken TEXT, attributionChannel TEXT, attributionLabel TEXT, attribution TEXT, attributionAt TEXT);
    INSERT INTO reservations (id) VALUES (1);
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, requireTermsAcceptance INTEGER, lastSeenPluginVersion TEXT);
    INSERT INTO app_settings VALUES (1, 0, '1.2.3');
    CREATE TABLE plugin_settings (plugin_id TEXT, key TEXT, value TEXT, PRIMARY KEY (plugin_id, key));
  `);
  return db;
}

test('rule 7: setPublicOrigin marks the quote public and stores its capability token', () => {
  const db = database();
  sdk.core.reservations.setPublicOrigin(db, 1, 'tok');
  assert.deepEqual(db.prepare('SELECT requestOrigin, publicToken FROM reservations WHERE id = 1').get(), { requestOrigin: 'public', publicToken: 'tok' });
});

test('rule 7: setAttribution writes the four attribution columns', () => {
  const db = database();
  sdk.core.reservations.setAttribution(db, 1, { channel: 'google', label: 'Google', attribution: '{"a":1}', at: '2026-12-14T10:00:00.000Z' }); // date-literal-ok: fixture data written and read back, never compared with today
  assert.deepEqual(
    db.prepare('SELECT attributionChannel, attributionLabel, attribution, attributionAt FROM reservations WHERE id = 1').get(),
    { attributionChannel: 'google', attributionLabel: 'Google', attribution: '{"a":1}', attributionAt: '2026-12-14T10:00:00.000Z' }, // date-literal-ok: fixture data written and read back, never compared with today
  );
});

test('rule 7: the services run inside the caller transaction — a rollback undoes them', () => {
  const db = database();
  assert.throws(() => db.transaction(() => {
    sdk.core.reservations.setPublicOrigin(db, 1, 'tok');
    throw new Error('refused');
  })(), /refused/);
  assert.equal(db.prepare('SELECT requestOrigin FROM reservations WHERE id = 1').get().requestOrigin, null);
});

test('rule 7: the migration copies the legacy columns and the erasure puts them back through the core', () => {
  const db = database();
  copyFromAppSettings(db);
  assert.deepEqual(db.prepare("SELECT key, value FROM plugin_settings WHERE plugin_id = 'website-booking' ORDER BY key").all(),
    [{ key: 'lastSeenPluginVersion', value: '1.2.3' }, { key: 'requireTermsAcceptance', value: '0' }]);
  resetLegacyColumns(db);
  assert.deepEqual(db.prepare('SELECT requireTermsAcceptance, lastSeenPluginVersion FROM app_settings WHERE id = 1').get(), { requireTermsAcceptance: 1, lastSeenPluginVersion: '' });
});
