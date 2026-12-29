/**
 * specs/tech/prune-run-migrations.md rules 3, 9-11, 21 — the plugins whose pruned migrations were folded into their first `CREATE`:
 * a fresh install and the production database of v4.32.0 end with the same plugin schema, the production database boots with the
 * floor guard as the only migration to run, and a database older than the newest pruned effect leaves the plugin off.
 *
 * `fixtures/production-schema-v4.32.0.json` is the sqlite_master and the ledger of production (structure only, never a row).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { runPluginMigrations, ledgerName } = require('../plugins/sdk/pluginMigrations');
const { shimReadViews } = require('./readViewsFixture');
const { skipWithout } = require('../plugins/sdk/testing');

const PRODUCTION = require('./fixtures/production-schema-v4.32.0.json');

const GUARD = 'release_floor_v4_32_0';
const SKIP = { skip: skipWithout(['hourly-resources', 'guest-app', 'gift-vouchers', 'domain-privatization']) };
const PLUGINS = [
  {
    id: 'hourly-resources', migrations: () => { const m = require('../plugins/hourly-resources/migrations'); return m.MIGRATIONS; },
    kept: ['tables_v1', 'resource_bookings_counter_floor_v7'], since: ['resource_session_orders_requested_v1'], newest: { table: 'resource_session_orders', column: 'billing' },
  },
  {
    id: 'guest-app', migrations: () => require('../plugins/guest-app/migrations').MIGRATIONS,
    kept: ['guest_app_tables_v1', 'guest_orders_counter_floor_v5'], since: ['guest_orders_preorder_checked_v1', 'guest_bed_assignments_v1', 'guest_overflow_links_v1', 'guest_arrival_times_departure_v1', 'guest_ev_charging_v1', 'guest_estate_map_v1'], newest: { table: 'guest_arrival_signals' },
  },
  {
    id: 'gift-vouchers', migrations: () => require('../plugins/gift-vouchers/migrations').MIGRATIONS,
    kept: ['gift_vouchers_tables_v1'], since: ['gift_voucher_orders_payment_request_v1', 'gift_voucher_back_closing_line_v1'], newest: { table: 'gift_voucher_uses', column: 'billing' },
  },
  {
    id: 'domain-privatization', migrations: () => require('../plugins/domain-privatization/migrations').MIGRATIONS,
    kept: ['tables_v1'], newest: { table: 'privatization_properties', column: 'touristTaxDeclaredRow' },
  },
];

const handle = () => { const db = new Database(':memory:'); shimReadViews(db); db.pragma('foreign_keys = ON'); return db; };
const quiet = (fn) => { const log = console.log; console.log = () => {}; try { return fn(); } finally { console.log = log; } };

/** A database born by this version: the core schema, then the plugin's migrations. */
function freshWith(plugin) {
  const db = handle();
  quiet(() => bootstrap(db));
  runPluginMigrations(db, plugin.id, plugin.migrations());
  return db;
}

/** The production database of v4.32.0 rebuilt from its dump (tables, then indexes and triggers) and its ledger, then booted. */
function productionDb(without = []) {
  const db = handle();
  const objects = PRODUCTION.schema.filter((o) => o.sql && o.type !== 'view');
  for (const o of objects.filter((x) => x.type === 'table')) db.exec(o.sql);
  for (const o of objects.filter((x) => x.type !== 'table')) db.exec(o.sql);
  const record = db.prepare('INSERT INTO migrations (name) VALUES (?)');
  for (const name of PRODUCTION.migrations) if (!without.includes(name)) record.run(name);
  quiet(() => bootstrap(db));
  return db;
}

const tidy = (sql) => (sql == null ? null : sql.replace(/["`]/g, '').replace(/\s+/g, ' ').replace(/ ?([(),]) ?/g, '$1').trim());

/** Every CHECK clause of a CREATE TABLE text, balanced on its parentheses. */
function checksOf(sql) {
  const found = [];
  const re = /CHECK\s*\(/gi;
  let match;
  while ((match = re.exec(sql))) {
    let depth = 1;
    let i = re.lastIndex;
    while (depth > 0 && i < sql.length) { if (sql[i] === '(') depth += 1; else if (sql[i] === ')') depth -= 1; i += 1; }
    found.push(tidy(sql.slice(match.index, i)));
  }
  return found.sort();
}

/** What rule 21 compares for one table: columns by name, indexes, foreign keys, CHECK clauses, triggers. Column order is not compared. */
function shapeOf(db, table) {
  const q = (name) => `"${name}"`;
  const columns = Object.fromEntries(db.prepare(`PRAGMA table_xinfo(${q(table)})`).all()
    .map((c) => [c.name, { type: c.type, notnull: c.notnull, dflt: c.dflt_value, pk: c.pk, hidden: c.hidden }]));
  const indexes = db.prepare(`PRAGMA index_list(${q(table)})`).all().map((ix) => ({
    // An automatic index is named by SQLite from the table and its rank: keyed by its columns instead.
    unique: ix.unique, origin: ix.origin, partial: ix.partial,
    cols: db.prepare(`PRAGMA index_xinfo(${q(ix.name)})`).all().filter((c) => c.key).map((c) => `${c.name}${c.desc ? ' desc' : ''}:${c.coll}`),
    name: ix.origin === 'c' ? ix.name : '',
    sql: ix.origin === 'c' ? tidy(db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(ix.name).sql) : '',
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${q(table)})`).all()
    .map((f) => `${f.from}->${f.table}.${f.to} ${f.on_update}/${f.on_delete}/${f.match}`).sort();
  const tableSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table).sql;
  const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name").all(table)
    .map((t) => `${t.name}: ${tidy(t.sql)}`);
  return { columns, indexes, foreignKeys, checks: checksOf(tableSql), triggers };
}

/** The tables a plugin's migrations create on a database that has only the core schema. */
function pluginTables(plugin) {
  const core = handle();
  quiet(() => bootstrap(core));
  const before = new Set(core.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
  runPluginMigrations(core, plugin.id, plugin.migrations());
  const tables = core.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .map((t) => t.name).filter((name) => !before.has(name)).sort();
  core.close();
  return tables;
}

for (const plugin of PLUGINS) {
  test(`${plugin.id}: a fresh install and the production database of v4.32.0 end with the same plugin schema (rule 21)`, SKIP, () => {
    const tables = pluginTables(plugin);
    assert.ok(tables.length > 0);
    const fresh = freshWith(plugin);
    const production = productionDb();
    runPluginMigrations(production, plugin.id, plugin.migrations());
    for (const table of tables) assert.deepEqual(shapeOf(fresh, table), shapeOf(production, table), `${plugin.id}.${table}`);
    fresh.close();
    production.close();
  });

  test(`${plugin.id}: the production database boots with ${GUARD}, then only the migrations added after the floor (rule 10)`, SKIP, () => {
    const production = productionDb();
    const ran = runPluginMigrations(production, plugin.id, plugin.migrations());
    // The guard runs first, then only the migrations added after the floor.
    assert.equal(ran, 1 + (plugin.since || []).length);
    assert.ok(production.prepare('SELECT 1 FROM migrations WHERE name = ?').get(ledgerName(plugin.id, GUARD)));
    assert.equal(runPluginMigrations(production, plugin.id, plugin.migrations()), 0);
    production.close();
  });

  test(`${plugin.id}: a database older than the newest pruned effect leaves the plugin off, naming the missing piece (rule 10)`, SKIP, () => {
    const production = productionDb();
    const { table, column } = plugin.newest;
    production.pragma('foreign_keys = OFF');
    production.exec(column ? `ALTER TABLE "${table}" DROP COLUMN "${column}"` : `DROP TABLE "${table}"`);
    assert.throws(
      () => runPluginMigrations(production, plugin.id, plugin.migrations()),
      (err) => err.message.includes('base antérieure') && err.message.includes('GuestFlow v4.32.0') && err.message.includes(column || table),
    );
    assert.equal(production.prepare('SELECT 1 FROM migrations WHERE name = ?').get(ledgerName(plugin.id, GUARD)), undefined, 'the guard is not recorded, the host rolls it back');
    production.close();
  });

  test(`${plugin.id}: the migrations left are the kept ones and the guard, none a pruned name (rule 3)`, SKIP, () => {
    const names = plugin.migrations().map((m) => m.name);
    // A migration added after the floor comes after the guard: a database below the floor is refused before it runs.
    assert.deepEqual(names, [...plugin.kept, GUARD, ...(plugin.since || [])]);
    assert.ok((plugin.since || []).every((name) => !PRODUCTION.migrations.includes(ledgerName(plugin.id, name))), 'a name added after the floor is new to production');
    assert.ok(!PRODUCTION.migrations.includes(ledgerName(plugin.id, GUARD)), 'the guard name is new to production');
    assert.equal(new Set(names).size, names.length);
    assert.ok(plugin.kept.every((name) => PRODUCTION.migrations.includes(ledgerName(plugin.id, name))), 'a kept name is one production already recorded');
  });
}
