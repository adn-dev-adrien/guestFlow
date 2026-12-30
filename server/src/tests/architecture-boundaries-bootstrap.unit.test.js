/**
 * specs/tech/architecture-boundaries.md rule 8, specs/tech/migrations-baseline.md, specs/tech/prune-run-migrations.md rules 2, 7-8 —
 * `database.js` opens the handle, `db/bootstrap.js` replays `schema.sql` (the whole schema) and runs the seeds and the boot migrations
 * of the changes since v4.32.0, once: a fresh database ends with the schema, the rows and the schema floor of the installed release,
 * a second boot runs nothing, a v4.32.0 database receives only the drop of the legacy settings columns, and a database older than v4.32.0 is refused.
 *
 * `fixtures/production-schema-v4.32.0.json` is the sqlite_master (structure only, never a row) and the ledger of the production
 * database at v4.32.0, read-only on 2026-12-18; it also holds the tables of the plugins installed there.
 */
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap, STEPS, OLDER_DATABASE_MESSAGE } = require('../db/bootstrap');
const { RELEASE_MIGRATIONS } = require('../db/releaseFloor');
const { LEGACY_COLUMNS } = require('../migrations/dropLegacySettingsColumns');
const { DROPPED_COLUMNS, COLUMNS_DROPPED, SOLIOMAP_KEPT, WIFI_CLEARED } = require('../migrations/settingsFewerFieldsMigration');

// The columns the changes since v4.32.0 add (their ALTER is in `migrations/steps/sinceInstalledRelease.js`): production does not hold them yet.
const ADDED_SINCE_V4_32 = {
  resources: ['ignitionLeadMinutes:INTEGER:0:null:0'],
  properties: ["earliestCheckIn:TEXT:0:'13:00':0", "latestCheckOut:TEXT:0:'13:00':0"],
  reservations: ['lateDepartureDueTime:TEXT:0:null:0', 'complementOfferedGaps:TEXT:0:null:0'],
  reservation_options: ['insuranceMarginVatRate:REAL:0:null:0', 'insurancePremiumCents:INTEGER:0:null:0'],
  platforms: ['babyBedFree:INTEGER:1:0:0'],
  property_options: ['alwaysVisible:INTEGER:1:0:0'],
  payment_tenders: ['plannedBankDate:TEXT:0:null:0', 'chequeNumber:TEXT:0:null:0'],
  // A new table, created by the schema replay (specs/pricing/hourly-absences.md).
  ical_sources: ['listingId:INTEGER:0:null:0'],
  // New tables, created by the schema replay (specs/platforms/grouped-platform-listings.md); `reportedPrices` by the boot migration (specs/platforms/grouped-listing-price-grid.md).
  ical_listings: ["createdAt:TEXT:0:datetime('now'):0", 'icalToken:TEXT:1:null:0', 'id:INTEGER:0:null:1', 'leadPropertyId:INTEGER:1:null:0', 'name:TEXT:1:null:0', 'reportedPrices:TEXT:0:null:0', "updatedAt:TEXT:0:datetime('now'):0"],
  ical_listing_properties: ['listingId:INTEGER:1:null:1', 'propertyId:INTEGER:1:null:2'],
  operator_absences: ["createdAt:TEXT:0:datetime('now'):0", 'endAt:TEXT:1:null:0', 'id:INTEGER:0:null:1', "label:TEXT:1:'Absence':0", 'startAt:TEXT:1:null:0', "updatedAt:TEXT:0:datetime('now'):0"],
  // specs/options/option-purchase-reminder.md: two columns by the boot migration, the log table by the schema replay.
  options: ['purchaseReminder:INTEGER:1:0:0'],
  user_push_prefs: ['purchaseReminder:INTEGER:1:1:0'],
  purchase_reminder_log: ['date:TEXT:1:null:0', 'optionId:INTEGER:1:null:0', "sentAt:TEXT:1:datetime('now'):0", 'source:TEXT:1:null:0', 'sourceId:INTEGER:1:null:0'],
  // A new table, created by the schema replay (specs/platforms/mail-intake-on-ical-arrival.md rule 10).
  unfilled_stay_acknowledgements: ['acknowledgedAt:TEXT:1:null:0', 'reservationId:INTEGER:0:null:1'],
};
const SETTINGS_FEWER_FIELDS = [COLUMNS_DROPPED, SOLIOMAP_KEPT, WIFI_CLEARED, 'confirmation_stay_hours_line_v1'];
const { getAppVersion } = require('../domains/settings/utils/appVersion');

const PRODUCTION = require('./fixtures/production-schema-v4.32.0.json');
const { shimReadViews } = require('./readViewsFixture');

const tempDirs = [];
const tempDb = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-bootstrap-'));
  tempDirs.push(dir);
  return path.join(dir, 'guestflow.db');
};
test.after(() => { for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true }); });

const openHandle = (file) => {
  const db = new Database(file);
  shimReadViews(db);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
};

const normalise = (sql) => (sql == null ? null : sql.replace(/\s+/g, ' ').trim());

const dump = (db) => {
  const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type <> 'view'").all()
    .map((row) => ({ ...row, sql: normalise(row.sql) }))
    .sort((a, b) => (a.type + a.name).localeCompare(b.type + b.name));
  const migrations = db.prepare('SELECT name FROM migrations ORDER BY name').all().map((row) => row.name);
  const rowCounts = {};
  for (const table of schema.filter((o) => o.type === 'table')) {
    rowCounts[table.name] = db.prepare(`SELECT COUNT(*) AS c FROM "${table.name}"`).get().c;
  }
  return { schema, migrations, rowCounts };
};

/** The shape of a schema independent of the column order an ALTER gives: columns, indexes and triggers by name. */
const structure = (db) => {
  const tables = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    tables[name] = db.prepare(`PRAGMA table_info("${name}")`).all()
      .map((c) => `${c.name}:${c.type}:${c.notnull}:${c.dflt_value}:${c.pk}`).sort();
  }
  const others = db.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('index', 'trigger') AND name NOT LIKE 'sqlite_%'").all()
    .map((o) => `${o.type}:${o.name}`).sort();
  return { tables, others };
};

/** Captures what the boot prints, as the migrations announce themselves with `[migration:…]`, `[seed:…]`, `[schema]`. */
const captureLogs = (fn) => {
  const lines = [];
  const log = mock.method(console, 'log', (...args) => { lines.push(args.join(' ')); });
  const warn = mock.method(console, 'warn', (...args) => { lines.push(args.join(' ')); });
  try { fn(); } finally { log.mock.restore(); warn.mock.restore(); }
  return lines;
};

const migrationLines = (lines) => lines.filter((l) => /^\[(migration|schema)[:\]]/.test(l));

/** The production database of v4.32.0 rebuilt from its dump: tables first, then indexes and triggers (the read views are the boot's to create). */
const rebuild = (db, schema, names) => {
  const objects = schema.filter((o) => o.sql && o.type !== 'view');
  for (const o of objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  for (const o of objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  const record = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of names) record.run(name);
};

test('a fresh database ends with the schema production holds at v4.32.0 and the ledger names it still records', () => {
  const db = openHandle(tempDb());
  captureLogs(() => bootstrap(db));
  const fresh = structure(db);
  const migrations = dump(db).migrations;
  db.close();
  const production = openHandle(tempDb());
  rebuild(production, PRODUCTION.schema, []);
  const prod = structure(production);
  production.close();
  // Every table, index and trigger of a fresh database is production's, column by name and type (production keeps a few column
  // defaults of older releases and three leftover payment-method columns on `reservations`, which no fresh database has); production
  // also holds the tables of its plugins, which a fresh database creates at install.
  const nameAndType = (columns) => columns.map((c) => c.split(':').slice(0, 2).join(':'));
  for (const [name, columns] of Object.entries(fresh.tables)) {
    const wanted = nameAndType(columns);
    const added = nameAndType(ADDED_SINCE_V4_32[name] || []);
    assert.deepEqual(wanted.filter((c) => !nameAndType(prod.tables[name] || []).includes(c) && !added.includes(c)), [], name);
  }
  assert.deepEqual(fresh.others.filter((o) => !prod.others.includes(o)), []);
  assert.ok(RELEASE_MIGRATIONS.every((name) => migrations.includes(name)));
  const known = [...PRODUCTION.migrations, ...SETTINGS_FEWER_FIELDS];
  assert.ok(migrations.every((name) => known.includes(name)), migrations.filter((name) => !known.includes(name)).join(', '));
  assert.ok(migrations.includes('schema_floor:4.2.0'));
});

test('bootstrap twice on one handle runs no step the second time', () => {
  const db = openHandle(tempDb());
  captureLogs(() => bootstrap(db));
  const before = dump(db);
  const spies = STEPS.map((step) => mock.method(step, 'run'));
  const lines = captureLogs(() => bootstrap(db));
  const calls = spies.reduce((sum, spy) => sum + spy.mock.callCount(), 0);
  spies.forEach((spy) => spy.mock.restore());
  assert.equal(calls, 0);
  assert.deepEqual(lines, []);
  assert.deepEqual(dump(db), before);
  db.close();
});

test('a second boot of the same file records and announces no migration', () => {
  const file = tempDb();
  const first = openHandle(file);
  captureLogs(() => bootstrap(first));
  const firstDump = dump(first);
  first.close();
  const second = openHandle(file);
  const lines = captureLogs(() => bootstrap(second));
  const dumped = dump(second);
  second.close();
  assert.deepEqual(migrationLines(lines), []);
  assert.deepEqual(dumped.migrations, firstDump.migrations);
  assert.deepEqual(dumped.schema, firstDump.schema);
});

test('the production database of v4.32.0 runs the one drop of the legacy settings columns when it boots, keeps its rows and its ledger', () => {
  const db = openHandle(tempDb());
  rebuild(db, PRODUCTION.schema, PRODUCTION.migrations);
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja')").run();
  db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, finalPrice) VALUES (1, 1, 1, '2027-06-14', '2027-06-21', 700)").run(); // date-literal-ok: a stored stay the boot test only counts
  const before = structure(db);
  const lines = captureLogs(() => bootstrap(db));
  const dumped = dump(db);
  const stay = db.prepare('SELECT finalPrice, quoteOfferSnapshot FROM reservations WHERE id = 1').get();
  const after = structure(db);
  db.close();
  const legacy = new Set(LEGACY_COLUMNS.map(([column]) => column));
  delete before.tables.legacy_settings_seen;
  before.tables.app_settings = before.tables.app_settings.filter((c) => !legacy.has(c.split(':')[0]));
  for (const [table, columns] of Object.entries(DROPPED_COLUMNS)) {
    if (before.tables[table]) before.tables[table] = before.tables[table].filter((c) => !columns.includes(c.split(':')[0]));
  }
  for (const [table, columns] of Object.entries(ADDED_SINCE_V4_32)) before.tables[table] = [...(before.tables[table] || []), ...columns].sort();
  assert.deepEqual(after, before, 'only the legacy settings columns and their resync table are gone');
  assert.deepEqual(migrationLines(lines), ['[migration:legacy-settings] 56 app_settings columns dropped', `[migration:settings-fewer-fields] ${Object.values(DROPPED_COLUMNS).flat().length} columns dropped`]);
  assert.deepEqual(dumped.migrations, [...PRODUCTION.migrations, 'legacy_settings_columns_dropped_v1', ...SETTINGS_FEWER_FIELDS, `schema_floor:${getAppVersion()}`].sort());
  assert.deepEqual({ ...stay }, { finalPrice: 700, quoteOfferSnapshot: null });
});

test('the release floor is the v4.30.0 ledger, the five names its index.js recorded and the two names v4.31.0 added', () => {
  assert.equal(RELEASE_MIGRATIONS.length, 79);
  assert.equal(new Set(RELEASE_MIGRATIONS).size, RELEASE_MIGRATIONS.length);
  assert.ok(RELEASE_MIGRATIONS.every((name) => PRODUCTION.migrations.includes(name)), 'production at v4.32.0 holds every name');
  assert.ok(RELEASE_MIGRATIONS.includes('quote_transfer_blocks_v1') && RELEASE_MIGRATIONS.includes('emails_without_wifi_v1'));
});

test('a database missing any single migration of v4.32.0 is refused before anything runs, naming it', () => {
  for (const missing of [RELEASE_MIGRATIONS[0], 'balance_received_amount_v1', 'emails_without_wifi_v1']) {
    const db = openHandle(tempDb());
    rebuild(db, PRODUCTION.schema, RELEASE_MIGRATIONS.filter((name) => name !== missing));
    const before = dump(db);
    assert.throws(() => bootstrap(db), (err) => err.message.startsWith(OLDER_DATABASE_MESSAGE) && err.message.includes(`Missing migrations: ${missing}.`));
    assert.deepEqual(dump(db), before);
    assert.doesNotThrow(() => { db.prepare('SELECT 1').get(); });
    db.close();
  }
  assert.match(OLDER_DATABASE_MESSAGE, /^Database older than v4\.32\.0: install v4\.32\.0 first, then this version\.$/);
});

test('a database holding every migration of v4.32.0 boots', () => {
  const db = openHandle(tempDb());
  rebuild(db, PRODUCTION.schema, RELEASE_MIGRATIONS);
  assert.doesNotThrow(() => captureLogs(() => bootstrap(db)));
  db.close();
});

test('a database with core tables and no ledger at all is refused too, and an empty file boots', () => {
  const old = openHandle(tempDb());
  // legacy schema: a database with core tables and no ledger is the older-database case the boot must refuse
  old.exec('CREATE TABLE reservations (id INTEGER PRIMARY KEY)');
  assert.throws(() => bootstrap(old), (err) => err.message.startsWith(OLDER_DATABASE_MESSAGE));
  old.close();

  const empty = openHandle(tempDb());
  assert.doesNotThrow(() => captureLogs(() => bootstrap(empty)));
  empty.close();
});

test('database.js opens the handle and creates no table', () => {
  const file = tempDb();
  const probe = require('child_process').spawnSync(process.execPath, ['-e', `
    const db = require(${JSON.stringify(path.join(__dirname, '..', 'database.js'))});
    process.stdout.write(String(db.prepare("SELECT COUNT(*) AS c FROM sqlite_master").get().c));
  `], { env: { PATH: process.env.PATH, DB_PATH: file }, encoding: 'utf8', timeout: 30000 });
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(probe.stdout, '0');
});
