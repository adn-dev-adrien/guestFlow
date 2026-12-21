// specs/settings/settings-fewer-fields.md rules 18 and 24 — the boot migration: unread plugin settings deleted, the outside-VAT setting
// dropped only when no rate would change, the unread columns dropped once; idempotent, on a database that has them and on one that does not.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../migrations/settingsFewerFieldsMigration');

function oldDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE migrations (name TEXT PRIMARY KEY); -- legacy schema: the database before the migration
    CREATE TABLE plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (plugin_id, key));
    CREATE TABLE vat_external_rates (vatClass TEXT PRIMARY KEY, rate REAL NOT NULL); -- legacy schema: the database before the migration
    CREATE VIEW read_vat_external_rates AS SELECT vatClass, rate FROM vat_external_rates;
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, sellableExternally INTEGER NOT NULL DEFAULT 0, hourlyDegressiveTiers TEXT NOT NULL DEFAULT '[]'); -- legacy schema: the database before the migration
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, poolSeasonStart TEXT DEFAULT '06-15', poolSeasonEnd TEXT DEFAULT '08-31', vatRate REAL); -- legacy schema: the database before the migration
    CREATE TABLE properties (id INTEGER PRIMARY KEY, poolSeasonStart TEXT, hasFilterCoffeeMaker INTEGER NOT NULL DEFAULT 0); -- legacy schema: the database before the migration
    INSERT INTO app_settings (id, vatRate) VALUES (1, 10);
    INSERT INTO properties (id, poolSeasonStart, hasFilterCoffeeMaker) VALUES (1, '06-15', 1);
  `);
  return db;
}
const setting = (db, plugin, key, value) => db.prepare('INSERT INTO plugin_settings (plugin_id, key, value) VALUES (?, ?, ?)').run(plugin, key, value);
const stored = (db, plugin, key) => (db.prepare('SELECT value FROM plugin_settings WHERE plugin_id = ? AND key = ?').get(plugin, key) || {}).value;
const columns = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
const verified = { awaiting: () => false };

test('rule 24 — the plugin settings nobody reads are deleted, the others stay', () => {
  const db = oldDb();
  setting(db, 'google-vacation-rentals', 'fullResendHour', '4');
  setting(db, 'google-vacation-rentals', 'mode', 'envoi');
  ['estatePosition', 'arrivalName', 'arrivalPosition', 'arrivalGooglePlaceId', 'appName'].forEach((key) => setting(db, 'guest-app', key, 'x'));
  migration.run(db, verified);
  assert.equal(stored(db, 'google-vacation-rentals', 'fullResendHour'), undefined);
  assert.equal(stored(db, 'google-vacation-rentals', 'mode'), 'envoi');
  assert.equal(stored(db, 'guest-app', 'estatePosition'), undefined);
  assert.equal(stored(db, 'guest-app', 'appName'), 'x');
});

test('rule 24 — the unread columns are dropped once, the readable ones stay, a second run changes nothing', () => {
  const db = oldDb();
  assert.equal(migration.run(db, verified).dropped, 4);
  assert.deepEqual(columns(db, 'app_settings'), ['id', 'vatRate']);
  assert.deepEqual(columns(db, 'properties'), ['id', 'poolSeasonStart']);
  assert.deepEqual(columns(db, 'resources'), ['id', 'name', 'sellableExternally']);
  assert.equal(db.prepare('SELECT poolSeasonStart FROM properties').get().poolSeasonStart, '06-15', 'the property column of the same name is another column');
  assert.equal(migration.run(db, verified).dropped, 0);
});

test('rule 24 — a release the helper may still roll back leaves the columns alone, the drop comes with the verdict', () => {
  const db = oldDb();
  assert.equal(migration.run(db, { awaiting: () => true }).deferred, true);
  assert.ok(columns(db, 'app_settings').includes('poolSeasonStart'));
  assert.equal(migration.dropColumns(db, verified).dropped, 4);
});

test('rule 24 — a database that never had the columns, or the tables, boots without a change', () => {
  const db = new Database(':memory:');
  assert.deepEqual(migration.run(db, verified), { dropped: 0 });
  // legacy schema: a database that never had the columns
  db.exec('CREATE TABLE migrations (name TEXT PRIMARY KEY); CREATE TABLE app_settings (id INTEGER PRIMARY KEY)');
  assert.deepEqual(migration.run(db, verified), { dropped: 0 });
});

test('rule 18 — a database without the setting, or without plugin settings, is left alone', () => {
  assert.deepEqual(migration.retireOutsideVatSetting(oldDb()), { dropped: false });
  assert.deepEqual(migration.retireOutsideVatSetting(new Database(':memory:')), { dropped: false });
});

test('rule 20 — an install with the guest app that never typed the Soliomap address keeps the one it used, once', () => {
  const db = oldDb();
  db.exec('CREATE TABLE plugins (id TEXT PRIMARY KEY); INSERT INTO plugins (id) VALUES (\'guest-app\')');
  assert.equal(migration.keepSoliomapAddress(db), true);
  assert.equal(stored(db, 'guest-app', 'soliomapUrl'), 'https://map.domainesolio.com');
  db.prepare("DELETE FROM plugin_settings WHERE key = 'soliomapUrl'").run();
  assert.equal(migration.keepSoliomapAddress(db), false, 'cleared by the operator: not written back');
});

test('rule 20 — an address already typed stays, and an install without the guest app gets none', () => {
  const typed = oldDb();
  typed.exec("CREATE TABLE plugins (id TEXT PRIMARY KEY); INSERT INTO plugins (id) VALUES ('guest-app')");
  setting(typed, 'guest-app', 'soliomapUrl', 'https://map.example.test');
  migration.keepSoliomapAddress(typed);
  assert.equal(stored(typed, 'guest-app', 'soliomapUrl'), 'https://map.example.test');
  const without = oldDb();
  without.exec('CREATE TABLE plugins (id TEXT PRIMARY KEY)');
  migration.keepSoliomapAddress(without);
  assert.equal(stored(without, 'guest-app', 'soliomapUrl'), undefined);
});
