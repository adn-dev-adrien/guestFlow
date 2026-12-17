/**
 * specs/tech/architecture-boundaries.md rule 8, specs/tech/migrations-baseline.md — `database.js` opens the handle, `db/bootstrap.js`
 * replays `schema.sql` (the whole schema) and runs the seeds and the boot migrations of the changes since v4.30.0, once: a fresh
 * database ends with the schema, the rows and the schema floor the inline migrations of v4.30.0 produced, a second boot runs nothing, a
 * v4.30.0 database receives only the changes made since, and a database older than v4.30.0 is refused.
 *
 * `fixtures/bootstrap-schema-v4.30.0.json` is the dump (sqlite_master as stored, the names recorded in `migrations`, and the row count of
 * every table) of a fresh database built by the code of 11c20feb5, the last commit before the split (v4.30.0 plus the quote payment
 * offer). `fixtures/release-v4.30.0-schema.json` is the sqlite_master and the ledger of a fresh database of the tag v4.30.0 itself.
 */
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap, STEPS, OLDER_DATABASE_MESSAGE } = require('../db/bootstrap');
const { RELEASE_V4_30_0_MIGRATIONS } = require('../db/releaseFloor');

const GOLDEN = require('./fixtures/bootstrap-schema-v4.30.0.json');
const RELEASE = require('./fixtures/release-v4.30.0-schema.json');
const { shimReadViews } = require('./readViewsFixture');

// What a production database holds: the ledger of a fresh database plus the names the v4.30.0 index.js recorded after the boot.
const withIndexNames = (names) => [...new Set([...names, ...RELEASE_V4_30_0_MIGRATIONS])];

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
const GOLDEN_SCHEMA = GOLDEN.schema.map((o) => ({ ...o, sql: normalise(o.sql) }));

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

test('a fresh database ends with the v4.30.0 schema, the same rows and the migrations it still records', () => {
  const db = openHandle(tempDb());
  captureLogs(() => bootstrap(db));
  const dumped = dump(db);
  db.close();
  // The boot migrations of the old releases are gone: what the ledger holds is what v4.30.0 recorded (the golden dump plus the
  // names its index.js recorded), and it keeps the schema floor the updater reads.
  assert.ok(dumped.migrations.every((name) => GOLDEN.migrations.includes(name) || RELEASE_V4_30_0_MIGRATIONS.includes(name)), dumped.migrations.join(', '));
  assert.ok(RELEASE_V4_30_0_MIGRATIONS.every((name) => dumped.migrations.includes(name)));
  assert.ok(dumped.migrations.includes('schema_floor:4.2.0'));
  assert.deepEqual(dumped.schema, GOLDEN_SCHEMA);
  const { migrations: _recorded, ...counts } = dumped.rowCounts;
  const { migrations: _golden, ...goldenCounts } = GOLDEN.rowCounts;
  assert.deepEqual(counts, goldenCounts);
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
  assert.deepEqual(dumped.schema, GOLDEN_SCHEMA);
});

test('a database already at the v4.30.0 schema runs no migration when it boots', () => {
  const db = openHandle(tempDb());
  // The database the code of v4.30.0 left behind, rebuilt from the golden dump: its tables, then the rest, and the ledger.
  const objects = GOLDEN.schema.filter((o) => o.sql);
  for (const o of objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  for (const o of objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  const record = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of withIndexNames(GOLDEN.migrations)) record.run(name);

  const lines = captureLogs(() => bootstrap(db));
  const dumped = dump(db);
  db.close();
  assert.deepEqual(migrationLines(lines), []);
  assert.deepEqual(dumped.migrations, withIndexNames(GOLDEN.migrations).sort());
  assert.deepEqual(dumped.schema, GOLDEN_SCHEMA);
});

const rebuild = (db, schema, names) => {
  const objects = schema.filter((o) => o.sql);
  for (const o of objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  for (const o of objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  const record = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of names) record.run(name);
};

test('a database of the release v4.30.0 receives only the changes made since, and keeps its rows', () => {
  const db = openHandle(tempDb());
  rebuild(db, RELEASE.schema, withIndexNames(RELEASE.migrations));
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja')").run();
  db.prepare("INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, finalPrice) VALUES (1, 1, 1, '2027-06-14', '2027-06-21', 700)").run(); // date-literal-ok: a stored stay the boot test only counts
  db.prepare("INSERT INTO payment_links (reservationId, type, amountCents) VALUES (1, 'deposit', 7000)").run();

  captureLogs(() => bootstrap(db));
  const dumped = dump(db);
  const fromDump = db;
  const kept = {
    stay: db.prepare('SELECT finalPrice, quoteOfferSnapshot FROM reservations WHERE id = 1').get(),
    link: db.prepare('SELECT type, amountCents FROM payment_links').get(),
    settings: db.prepare('SELECT directDepositEnabled, quoteInstallmentsEnabled FROM app_settings WHERE id = 1').get(),
  };
  const expected = openHandle(tempDb());
  expected.exec(GOLDEN.schema.filter((o) => o.sql && o.type === 'table').map((o) => `${o.sql};`).join('\n'));
  for (const o of GOLDEN.schema.filter((x) => x.sql && x.type !== 'table')) expected.exec(o.sql);
  assert.deepEqual(structure(fromDump), structure(expected));
  expected.close();
  fromDump.close();
  assert.match(dumped.schema.find((o) => o.name === 'payment_links').sql, /'installment-deposit'/);
  assert.deepEqual(kept.stay, { finalPrice: 700, quoteOfferSnapshot: null });
  assert.deepEqual(kept.link, { type: 'deposit', amountCents: 7000 });
  assert.deepEqual(kept.settings, { directDepositEnabled: 0, quoteInstallmentsEnabled: 0 });
  assert.ok(dumped.migrations.includes('quote_transfer_blocks_v1'));
  assert.ok(RELEASE.migrations.every((name) => dumped.migrations.includes(name)));
});

test('the release floor is the v4.30.0 ledger plus the names its index.js recorded', () => {
  const names = RELEASE.migrations.filter((name) => !name.startsWith('schema_floor:'));
  assert.ok(names.every((name) => RELEASE_V4_30_0_MIGRATIONS.includes(name)));
  assert.equal(RELEASE_V4_30_0_MIGRATIONS.length, names.length + 5);
  assert.equal(new Set(RELEASE_V4_30_0_MIGRATIONS).size, RELEASE_V4_30_0_MIGRATIONS.length);
});

test('a database missing any single migration of v4.30.0 is refused before anything runs, naming it', () => {
  for (const missing of [RELEASE_V4_30_0_MIGRATIONS[0], 'balance_received_amount_v1', 'solde_tax_recapture_v1']) {
    const db = openHandle(tempDb());
    rebuild(db, GOLDEN.schema, RELEASE_V4_30_0_MIGRATIONS.filter((name) => name !== missing));
    const before = dump(db);
    assert.throws(() => bootstrap(db), (err) => err.message.startsWith(OLDER_DATABASE_MESSAGE) && err.message.includes(`Missing migrations: ${missing}.`));
    assert.deepEqual(dump(db), before);
    assert.doesNotThrow(() => { db.prepare('SELECT 1').get(); });
    db.close();
  }
  assert.match(OLDER_DATABASE_MESSAGE, /^Database older than v4\.30\.0: install v4\.30\.0 first, then this version\.$/);
});

test('a database holding every migration of v4.30.0 boots', () => {
  const db = openHandle(tempDb());
  rebuild(db, GOLDEN.schema, RELEASE_V4_30_0_MIGRATIONS);
  assert.doesNotThrow(() => captureLogs(() => bootstrap(db)));
  db.close();
});

test('a database with core tables and no ledger at all is refused too, and an empty file boots', () => {
  const old = openHandle(tempDb());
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
