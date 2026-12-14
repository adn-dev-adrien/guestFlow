// specs/tech/architecture-boundaries.md rule 7 (and rule 5) — a plugin's migrations are recorded in, and forgotten from, the `migrations`
// ledger through `utils/migrationLedger.js`, the only writer of that table for the plugin host: once per name, in the migration's transaction.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { runPluginMigrations, forgetPluginMigrations } = require('../plugins/sdk/pluginMigrations');

const database = () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE migrations (name TEXT PRIMARY KEY, appliedAt TEXT DEFAULT CURRENT_TIMESTAMP); CREATE TABLE t (n INTEGER)');
  return db;
};

test('rule 7: each migration runs once and is recorded as plugin:<id>:<name>', () => {
  const db = database();
  const migrations = [{ name: 'a', up: (d) => d.prepare('INSERT INTO t VALUES (1)').run() }];
  assert.equal(runPluginMigrations(db, 'demo', migrations), 1);
  assert.equal(runPluginMigrations(db, 'demo', migrations), 0);
  assert.deepEqual(db.prepare('SELECT name FROM migrations').all(), [{ name: 'plugin:demo:a' }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM t').get().n, 1);
});

test('rule 7: a migration that throws leaves neither its writes nor its ledger row', () => {
  const db = database();
  assert.throws(() => runPluginMigrations(db, 'demo', [{ name: 'a', up: (d) => { d.prepare('INSERT INTO t VALUES (1)').run(); throw new Error('boom'); } }]), /boom/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM migrations').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM t').get().n, 0);
});

test('rule 7: forgetting a plugin removes its entries only', () => {
  const db = database();
  runPluginMigrations(db, 'demo', [{ name: 'a', up: () => {} }, { name: 'b', up: () => {} }]);
  runPluginMigrations(db, 'other', [{ name: 'a', up: () => {} }]);
  assert.equal(forgetPluginMigrations(db, 'demo'), 2);
  assert.deepEqual(db.prepare('SELECT name FROM migrations').all(), [{ name: 'plugin:other:a' }]);
});
