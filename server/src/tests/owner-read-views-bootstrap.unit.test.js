/**
 * specs/tech/owner-read-views.md rule 4 — at every start `db/bootstrap.js` drops every `read_` view and creates the published
 * ones, after the schema and the boot migrations; a join through a view keeps the plan of the join on the tables (rule 9).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { bootstrap, STEPS } = require('../db/bootstrap');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');
const { publishedViews, refreshReadViews, compileReadViews } = require('../db/readViews');

const freshDb = () => bootstrap(new Database(':memory:'));
const viewNames = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name").all().map((r) => r.name);

test('after bootstrap every published view exists, and only those', () => {
  const db = freshDb();
  assert.deepEqual(viewNames(db), publishedViews().map((v) => v.name).sort());
  assert.ok(viewNames(db).includes('read_migrations'));
});

test('a view returns the rows of its table, restricted to its columns', () => {
  const db = freshDb();
  db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run('owner-read-views-probe');
  const rows = db.prepare('SELECT * FROM read_migrations WHERE name = ?').all('owner-read-views-probe');
  assert.deepEqual(rows, [{ name: 'owner-read-views-probe' }]);
});

test('a stale read_ view is dropped at the next refresh, a view that is not read_ is kept', () => {
  const db = freshDb();
  db.exec('CREATE VIEW read_stale AS SELECT name FROM migrations');
  db.exec('CREATE VIEW other_view AS SELECT name FROM migrations');
  refreshReadViews(db);
  assert.ok(!viewNames(db).includes('read_stale'));
  assert.ok(viewNames(db).includes('other_view'));
});

test('a changed view is live after the refresh', () => {
  const db = freshDb();
  db.exec('DROP VIEW read_migrations');
  db.exec('CREATE VIEW read_migrations AS SELECT 1 AS wrong FROM migrations');
  refreshReadViews(db);
  assert.deepEqual(db.prepare('PRAGMA table_info(read_migrations)').all().map((c) => c.name), ['name']);
});

test('refreshing twice leaves the same views (idempotent)', () => {
  const db = freshDb();
  const sqlOf = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'view' ORDER BY name").all();
  const before = sqlOf();
  refreshReadViews(db);
  refreshReadViews(db);
  assert.deepEqual(sqlOf(), before);
});

test('a failing view rolls the whole refresh back', () => {
  const db = freshDb();
  const before = viewNames(db);
  const original = db.exec.bind(db);
  db.exec = (sql) => { if (/^CREATE VIEW "read_migrations"/.test(sql)) throw new Error('boom'); return original(sql); };
  assert.throws(() => refreshReadViews(db), /boom/);
  db.exec = original;
  assert.deepEqual(viewNames(db), before);
});

test('a view over a missing column stops the boot, not its first read (rule 4)', () => {
  const db = freshDb();
  db.exec('DROP VIEW read_property_arrival_facts; ALTER TABLE property_arrival_facts DROP COLUMN accessFr');
  refreshReadViews(db);
  assert.throws(() => compileReadViews(db), /no such column: accessFr/);
});

test('a join through a view is flattened: the plan names the table, with no co-routine and no materialisation', () => {
  const db = freshDb();
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail);
  const viewSql = "SELECT a.name FROM read_migrations a JOIN read_migrations b ON b.name = a.name WHERE a.name = 'x'";
  const tableSql = viewSql.replace(/read_migrations/g, 'migrations');
  const throughView = plan(viewSql);
  const onTables = plan(tableSql);
  assert.equal(normalisePlan(throughView.join('\n'), viewSql), normalisePlan(onTables.join('\n'), tableSql));
  assert.ok(!throughView.some((line) => /CO-ROUTINE|MATERIALIZE/.test(line)), throughView.join('\n'));
});

test('a view over a table a boot step rebuilds does not block it: the views are dropped first and created again last', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-read-views-'));
  const file = path.join(dir, 'gf.db');
  try {
    const first = bootstrap(new Database(file));
    const stored = first.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get().sql;
    first.exec('CREATE VIEW read_payment_links_probe AS SELECT id, type FROM payment_links');
    first.close();

    // A boot step that rebuilds the table the view reads, as the table-rebuilding migrations do.
    const rebuild = { run(db) { db.pragma('foreign_keys = OFF'); db.exec(`ALTER TABLE payment_links RENAME TO payment_links_old; ${stored}; DROP TABLE payment_links_old`); db.pragma('foreign_keys = ON'); } };
    STEPS.push(rebuild);
    let second;
    try { second = bootstrap(new Database(file)); } finally { STEPS.splice(STEPS.indexOf(rebuild), 1); }
    assert.equal(second.prepare("SELECT sql FROM sqlite_master WHERE name = 'payment_links'").get().sql, stored);
    assert.deepEqual(viewNames(second), publishedViews().map((v) => v.name).sort());
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
