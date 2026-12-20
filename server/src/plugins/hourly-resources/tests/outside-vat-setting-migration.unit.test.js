// specs/settings/settings-fewer-fields.md rule 18 — the « TVA des ventes hors séjour » setting goes only when no rate would change, and the rate a
// sale outside a stay reads stays the same before and after the migration.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../../../migrations/settingsFewerFieldsMigration');
const { outsideVatRateOf } = require('../settings');

function oldDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (plugin_id, key));
    CREATE TABLE vat_external_rates (vatClass TEXT PRIMARY KEY, rate REAL NOT NULL); -- legacy schema: the database before the migration
    CREATE VIEW read_vat_external_rates AS SELECT vatClass, rate FROM vat_external_rates;
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, sellableExternally INTEGER NOT NULL DEFAULT 0); -- legacy schema: the database before the migration
  `);
  return db;
}
const setting = (db, plugin, key, value) => db.prepare('INSERT INTO plugin_settings (plugin_id, key, value) VALUES (?, ?, ?)').run(plugin, key, value);
const stored = (db, plugin, key) => (db.prepare('SELECT value FROM plugin_settings WHERE plugin_id = ? AND key = ?').get(plugin, key) || {}).value;

test('rule 18 — a rate typed on the class wins already: the setting goes, whatever it held', () => {
  const db = oldDb();
  setting(db, 'hourly-resources', 'standaloneVatRate', '5.5');
  db.prepare("INSERT INTO vat_external_rates VALUES ('resources', 10)").run();
  assert.deepEqual(migration.retireOutsideVatSetting(db), { dropped: true });
  assert.equal(stored(db, 'hourly-resources', 'standaloneVatRate'), undefined);
  assert.equal(outsideVatRateOf(db), 10);
});

test('rule 18 — without a class rate the setting that equals the 20 % fallback goes: no sale changes rate', () => {
  const db = oldDb();
  setting(db, 'hourly-resources', 'standaloneVatRate', '20');
  assert.equal(outsideVatRateOf(db), 20);
  assert.deepEqual(migration.retireOutsideVatSetting(db), { dropped: true });
  assert.equal(outsideVatRateOf(db), 20);
});

test('rule 18 — without a class rate, a setting that differs is refused and kept; the rate read stays the same and the resources are named', (t) => {
  const db = oldDb();
  db.exec("INSERT INTO resources (id, name, sellableExternally) VALUES (1, 'Sauna', 1), (2, 'Bain nordique', 1), (3, 'Salle', 0)");
  setting(db, 'hourly-resources', 'standaloneVatRate', '10');
  const logged = [];
  t.mock.method(console, 'error', (message) => logged.push(message));
  assert.deepEqual(migration.retireOutsideVatSetting(db), { kept: true, resources: ['Bain nordique', 'Sauna'] });
  assert.equal(stored(db, 'hourly-resources', 'standaloneVatRate'), '10');
  assert.equal(outsideVatRateOf(db), 10, 'the sales are still booked at the rate they were');
  assert.match(logged[0], /Bain nordique, Sauna/);
  db.prepare("INSERT INTO vat_external_rates VALUES ('resources', 10)").run();
  assert.deepEqual(migration.retireOutsideVatSetting(db), { dropped: true }, 'once the class rate is typed, the next start drops it');
});

