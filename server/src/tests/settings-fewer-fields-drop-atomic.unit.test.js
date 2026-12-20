// specs/settings/settings-fewer-fields.md rule 24 — the column drop is all or nothing: a column SQLite refuses to drop (a view still names it)
// rolls back the others and the ledger, so the schema floor is never raised on a half-dropped database.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../migrations/settingsFewerFieldsMigration');
const migrationLedger = require('../db/migrationLedger');

const columns = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

test('rule 24 — one column refused: none is dropped, nothing is recorded, the next start tries again', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE migrations (name TEXT PRIMARY KEY); -- legacy schema: the database before the migration
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, poolSeasonStart TEXT, poolSeasonEnd TEXT); -- legacy schema: the database before the migration
    CREATE TABLE properties (id INTEGER PRIMARY KEY, hasFilterCoffeeMaker INTEGER, hasWifi INTEGER); -- legacy schema: the database before the migration
    CREATE VIEW read_properties AS SELECT id, hasWifi FROM properties;
    CREATE TABLE resources (id INTEGER PRIMARY KEY, hourlyDegressiveTiers TEXT); -- legacy schema: the database before the migration
  `);
  const before = Object.fromEntries(['app_settings', 'properties', 'resources'].map((t) => [t, columns(db, t)]));
  const log = console.error;
  const said = [];
  console.error = (m) => said.push(m);
  try {
    assert.deepEqual(migration.dropColumns(db, { awaiting: () => false }), { dropped: 0 });
  } finally { console.error = log; }
  assert.deepEqual(Object.fromEntries(['app_settings', 'properties', 'resources'].map((t) => [t, columns(db, t)])), before);
  assert.equal(migrationLedger.isRecorded(db, migration.COLUMNS_DROPPED), false);
  assert.ok(said.some((m) => /nothing dropped/.test(m)));
  db.exec('DROP VIEW read_properties');
  assert.equal(migration.dropColumns(db, { awaiting: () => false }).dropped, 5);
});
