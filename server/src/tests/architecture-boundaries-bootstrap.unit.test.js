/**
 * specs/tech/architecture-boundaries.md rule 8 — `database.js` opens the handle, `db/bootstrap.js` replays `schema.sql`
 * and runs the boot migrations once: a fresh database ends with the schema the inline migrations of v4.30.0 produced,
 * a second boot runs nothing, and a database already at that schema runs no migration.
 *
 * `fixtures/bootstrap-schema-v4.30.0.json` is the dump (sqlite_master as stored, the names recorded in
 * `migrations`, and the row count of every table) of a fresh database built by the code of 11c20feb5, the last commit
 * before the split.
 */
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap, STEPS } = require('../db/bootstrap');

const GOLDEN = require('./fixtures/bootstrap-schema-v4.30.0.json');

const tempDirs = [];
const tempDb = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-bootstrap-'));
  tempDirs.push(dir);
  return path.join(dir, 'guestflow.db');
};
test.after(() => { for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true }); });

const openHandle = (file) => {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
};

const normalise = (sql) => (sql == null ? null : sql.replace(/\s+/g, ' ').trim());
const GOLDEN_SCHEMA = GOLDEN.schema.map((o) => ({ ...o, sql: normalise(o.sql) }));

const dump = (db) => {
  const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all()
    .map((row) => ({ ...row, sql: normalise(row.sql) }))
    .sort((a, b) => (a.type + a.name).localeCompare(b.type + b.name));
  const migrations = db.prepare('SELECT name FROM migrations ORDER BY name').all().map((row) => row.name);
  const rowCounts = {};
  for (const table of schema.filter((o) => o.type === 'table')) {
    rowCounts[table.name] = db.prepare(`SELECT COUNT(*) AS c FROM "${table.name}"`).get().c;
  }
  return { schema, migrations, rowCounts };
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

test('a fresh database ends with the v4.30.0 schema and the same recorded migrations', () => {
  const db = openHandle(tempDb());
  captureLogs(() => bootstrap(db));
  const dumped = dump(db);
  db.close();
  assert.deepEqual(dumped.migrations, GOLDEN.migrations);
  assert.deepEqual(dumped.schema, GOLDEN_SCHEMA);
  assert.deepEqual(dumped.rowCounts, GOLDEN.rowCounts);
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
  first.close();
  const second = openHandle(file);
  const lines = captureLogs(() => bootstrap(second));
  const dumped = dump(second);
  second.close();
  assert.deepEqual(migrationLines(lines), []);
  assert.deepEqual(dumped.migrations, GOLDEN.migrations);
  assert.deepEqual(dumped.schema, GOLDEN_SCHEMA);
});

test('a database already at the v4.30.0 schema runs no migration when it boots', () => {
  const db = openHandle(tempDb());
  // The database the code of v4.30.0 left behind, rebuilt from the golden dump: its tables, then the rest, and the ledger.
  const objects = GOLDEN.schema.filter((o) => o.sql);
  for (const o of objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  for (const o of objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  const record = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of GOLDEN.migrations) record.run(name);

  const lines = captureLogs(() => bootstrap(db));
  const dumped = dump(db);
  db.close();
  assert.deepEqual(migrationLines(lines), []);
  assert.deepEqual(dumped.migrations, GOLDEN.migrations);
  assert.deepEqual(dumped.schema, GOLDEN_SCHEMA);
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
