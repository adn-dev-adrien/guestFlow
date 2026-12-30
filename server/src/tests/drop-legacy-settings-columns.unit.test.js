/**
 * specs/tech/prune-run-migrations.md rules 15-18 — the `app_settings` columns the plugins moved into their own settings are dropped once,
 * with a schema floor, and never while one of them holds a value its plugin has no copy of.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { readSchemaFloor } = require('../db/schemaFloor');
const { dropLegacySettingsColumns, dropWhenVerified, LEGACY_COLUMNS, NAME } = require('../migrations/dropLegacySettingsColumns');
const { getAppVersion } = require('../domains/settings/utils/appVersion');
const { shimReadViews } = require('./readViewsFixture');

const PRODUCTION = require('./fixtures/production-schema-v4.32.0.json');

const quiet = (fn) => {
  const [log, error] = [console.log, console.error];
  const errors = [];
  console.log = () => {};
  console.error = (message) => errors.push(message);
  try { return { value: fn(), errors }; } finally { console.log = log; console.error = error; }
};

/** The production database of v4.32.0 as it was before this change: tables, indexes, triggers and the ledger, no view, no boot. */
function productionDb() {
  const db = new Database(':memory:');
  shimReadViews(db);
  const objects = PRODUCTION.schema.filter((o) => o.sql && o.type !== 'view');
  for (const o of objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  for (const o of objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  const record = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of PRODUCTION.migrations) record.run(name);
  db.prepare('INSERT OR IGNORE INTO app_settings (id) VALUES (1)').run();
  db.exec('ALTER TABLE resources ADD COLUMN ignitionLeadMinutes INTEGER'); // what this release's boot adds before the read views are built
  db.exec('ALTER TABLE reservations ADD COLUMN complementOfferedGaps TEXT');
  require('../migrations/guestEarlyLateBookingMigration').run(db);
  require('../migrations/chequePlannedBankDateMigration').run(db);
  return db;
}

const columnsOf = (db) => new Set(db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name));
const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

test('rules 15-16: the 56 columns and legacy_settings_seen go once, the ledger records it and the schema floor rises', () => {
  const db = productionDb();
  assert.equal(LEGACY_COLUMNS.length, 56);
  LEGACY_COLUMNS.forEach(([column]) => assert.ok(columnsOf(db).has(column), `${column} is in the production schema`));
  const floorBefore = readSchemaFloor(db);

  const { value, errors } = quiet(() => dropLegacySettingsColumns(db));

  assert.deepEqual({ ...value, errors }, { dropped: 56, errors: [] });
  LEGACY_COLUMNS.forEach(([column]) => assert.equal(columnsOf(db).has(column), false, column));
  assert.equal(hasTable(db, 'legacy_settings_seen'), false);
  assert.ok(columnsOf(db).has('companyName') && columnsOf(db).has('vatRate'), 'the core columns stay');
  assert.ok(db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(NAME));
  assert.equal(readSchemaFloor(db), getAppVersion());
  assert.notEqual(readSchemaFloor(db), floorBefore);
});

test('rule 17: a column holding a value with no copy in its plugin settings stops the drop, nothing is dropped, the boot goes on', () => {
  const db = productionDb();
  db.prepare("UPDATE app_settings SET googleCalendarId = 'cal-1', qontoClientId = 'cid' WHERE id = 1").run();
  db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('google-calendar', 'calendarId', 'cal-1')").run();
  db.prepare("DELETE FROM migrations WHERE name = 'plugin:online-payment:settings_from_app_settings_v1'").run();

  const { value, errors } = quiet(() => dropLegacySettingsColumns(db));

  assert.deepEqual(value, { dropped: 0, lost: ['qontoClientId'] });
  assert.match(errors[0], /qontoClientId/);
  assert.ok(columnsOf(db).has('googleCalendarId') && columnsOf(db).has('qontoClientId'));
  assert.equal(hasTable(db, 'legacy_settings_seen'), true);
  assert.equal(db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(NAME), undefined);

  db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('online-payment', 'qontoClientId', 'cid')").run();
  assert.equal(quiet(() => dropLegacySettingsColumns(db)).value.dropped, 56, 'once every value has its copy, the drop goes through');
});

test('rule 17: a key erased after the copy ran is no lost value — the copy marker in the ledger lets the drop through', () => {
  const db = productionDb();
  db.prepare("UPDATE app_settings SET googleOAuthRefreshTokenEncrypted = 'old-blob', qontoStagingTokenEncrypted = 'old' WHERE id = 1").run();
  db.prepare("DELETE FROM plugin_settings WHERE (plugin_id = 'google-calendar' AND key = 'refreshToken') OR (plugin_id = 'online-payment' AND key = 'qontoStagingTokenEncrypted')").run();
  assert.equal(quiet(() => dropLegacySettingsColumns(db)).value.dropped, 56);
});

test('rule 17: a column that holds its own default is no data, even without a key in the plugin settings', () => {
  const db = productionDb();
  db.prepare("UPDATE app_settings SET towelStockBathrobe = 0, neatEnvironment = 'staging', qontoConnectionStatus = 'not_connected', googleCalendarId = '' WHERE id = 1").run();
  assert.equal(quiet(() => dropLegacySettingsColumns(db)).value.dropped, 56);
});

test('rules 15-16: a second boot drops nothing and leaves the floor where it is', () => {
  const db = productionDb();
  quiet(() => dropLegacySettingsColumns(db));
  const floor = readSchemaFloor(db);
  assert.deepEqual(quiet(() => dropLegacySettingsColumns(db)).value, { dropped: 0 });
  assert.equal(readSchemaFloor(db), floor);
});

test('rules 15-16: the bootstrap of the production database runs the drop; a fresh install has none of the columns and records nothing', () => {
  const production = productionDb();
  quiet(() => bootstrap(production));
  LEGACY_COLUMNS.forEach(([column]) => assert.equal(columnsOf(production).has(column), false, column));
  assert.ok(production.prepare('SELECT 1 FROM migrations WHERE name = ?').get(NAME));
  assert.equal(production.prepare('SELECT * FROM read_app_settings WHERE id = 1').get().id, 1, 'the owner view reads what is left');

  const fresh = new Database(':memory:');
  shimReadViews(fresh);
  quiet(() => bootstrap(fresh));
  LEGACY_COLUMNS.forEach(([column]) => assert.equal(columnsOf(fresh).has(column), false, column));
  assert.equal(hasTable(fresh, 'legacy_settings_seen'), false);
  assert.equal(fresh.prepare('SELECT 1 FROM migrations WHERE name = ?').get(NAME), undefined);
  assert.equal(readSchemaFloor(fresh), '4.2.0');
});

test('rule 16bis: a release the helper may still roll back keeps the columns; the live process drops them once the verdict is in, read views in place', async () => {
  const db = productionDb();
  let awaiting = true;
  assert.deepEqual(dropLegacySettingsColumns(db, { awaiting: () => awaiting }), { dropped: 0, deferred: true });
  assert.ok(columnsOf(db).has('googleCalendarId'), 'the previous release still boots on this database');
  assert.equal(readSchemaFloor(db) === getAppVersion(), false, 'the floor is not raised before the drop');

  // The columns this release's boot adds before the views are rebuilt (migrations/steps/sinceInstalledRelease.js).
  db.exec('ALTER TABLE reservation_options ADD COLUMN insurancePremiumCents INTEGER; ALTER TABLE reservation_options ADD COLUMN insuranceMarginVatRate REAL; ALTER TABLE ical_sources ADD COLUMN listingId INTEGER; ALTER TABLE property_options ADD COLUMN alwaysVisible INTEGER NOT NULL DEFAULT 0; ALTER TABLE options ADD COLUMN purchaseReminder INTEGER NOT NULL DEFAULT 0');
  // The read views of this release, as its boot leaves them.
  require('../db/readViews').refreshReadViews(db);
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'read_app_settings'").get());
  const timer = quiet(() => dropWhenVerified(db, { awaiting: () => awaiting, everyMs: 5 })).value;
  assert.ok(timer, 'a deferred drop is watched');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(columnsOf(db).has('googleCalendarId'), 'still waiting');
  awaiting = false;
  const log = console.log;
  console.log = () => {};
  try { await new Promise((resolve) => setTimeout(resolve, 40)); } finally { console.log = log; }
  assert.equal(columnsOf(db).has('googleCalendarId'), false);
  assert.ok(db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(NAME));
  assert.equal(dropWhenVerified(db, { awaiting: () => false }), null, 'nothing left to watch');
});
