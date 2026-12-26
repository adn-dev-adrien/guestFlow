/**
 * Test database on the schema production runs (specs/tech/tests-on-the-full-schema.md rules 1-4, 7).
 *
 *   testDb()                          bare: every table, index, trigger and view of `bootstrap()`, no row but the ledger
 *   testDb({ seeded: true })          what a first boot leaves (settings row, admin, options, email templates…)
 *   testDb({ plugins: ['linen'] })    + those plugins' tables (`applyPluginSchema`), also seeded when asked
 *
 * Each call returns a new in-memory handle copied from a template cached on disk under the server's
 * `node_modules/.cache`, keyed by a content hash of every input that shapes it. Row seeders (`insertRow`, `settings`,
 * `property`, `client`, `reservation`, `option`) write raw rows with only what the schema requires; a seeder never
 * decides a money column. A handle carries no `ensureDefault*` / `generateDevisNumber` helper (the first-boot step
 * attaches them to the app's handle): a test needing one defines it, as before.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SRC = path.resolve(__dirname, '..');
const CACHE_DIR = path.resolve(SRC, '..', 'node_modules', '.cache', 'guestflow-test-db');

const listFiles = (dir, keep) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      // A plugin app's installed dependencies and build output are not what shapes a template (tests-ci-4).
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') walk(p); } else if (keep(p)) out.push(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
};

const isTestFile = (p) => /\.test\.js$/.test(p) || p.split(path.sep).includes('tests');

const hashFiles = (files, src) => {
  const h = crypto.createHash('sha256');
  for (const f of [...new Set(files)].sort()) h.update(path.relative(src, f)).update('\0').update(fs.readFileSync(f)).update('\0');
  return h.digest('hex').slice(0, 16);
};

const coreKeys = new Map();
/** Content hash of what shapes the core templates (rule 4). `src` is injectable so a test can prove a stale key is impossible. */
function coreKey(src = SRC) {
  if (src === SRC && coreKeys.has(src)) return coreKeys.get(src);
  const files = [
    path.join(src, 'schema.sql'),
    ...listFiles(path.join(src, 'db'), () => true),
    ...listFiles(path.join(src, 'migrations'), () => true),
    // bootstrap reaches schema-shaping modules all over the domains (standalone sales tables, triggers, default templates): hash them all.
    ...listFiles(path.join(src, 'domains'), (p) => !isTestFile(p)),
    ...listFiles(path.join(src, 'shared'), (p) => !isTestFile(p)),
    ...listFiles(path.join(src, 'plugins', 'hostSupport'), (p) => !isTestFile(p)),
    path.join(src, 'tests', 'testDb.js'),
  ].filter((f) => fs.existsSync(f));
  const key = hashFiles(files, src);
  if (src === SRC) coreKeys.set(src, key);
  return key;
}

const pluginKeys = new Map();
function pluginKey(plugins, src = SRC) {
  const memo = `${src}|${plugins.join('+')}`;
  if (src === SRC && pluginKeys.has(memo)) return pluginKeys.get(memo);
  const pluginsDir = path.join(src, 'plugins');
  const files = [
    ...listFiles(path.join(src, 'plugins', 'hostSupport'), (p) => !isTestFile(p)),
    ...['testing.js', 'pluginMigrations.js'].map((f) => path.join(src, 'plugins', 'sdk', f)).filter((f) => fs.existsSync(f)),
    ...plugins.flatMap((id) => listFiles(path.join(pluginsDir, id), (p) => !isTestFile(p))),
  ];
  const key = hashFiles(files, src);
  if (src === SRC) pluginKeys.set(memo, key);
  return key;
}

const variantName = ({ seeded, plugins }) => `${seeded ? 'seeded' : 'bare'}${plugins.length ? `-plugins-${plugins.join('+')}` : ''}`;

/** → the file name of a template: `<coreKey>-<variant>[-<pluginKey>].db`. */
function templateFileName({ seeded = false, plugins = [] } = {}, src = SRC) {
  const sorted = [...new Set(plugins)].sort();
  return `${coreKey(src)}-${variantName({ seeded, plugins: sorted })}${sorted.length ? `-${pluginKey(sorted, src)}` : ''}.db`;
}

const quiet = (fn) => {
  const log = console.log;
  console.log = () => {};
  try { return fn(); } finally { console.log = log; }
};

const emptyEveryTable = (db) => {
  db.pragma('foreign_keys = OFF');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'migrations'").pluck().all();
  // A delete trigger may write another table: sweep until nothing is left.
  for (let pass = 0; pass < 5; pass += 1) {
    for (const t of tables) db.exec(`DELETE FROM "${t}"`);
    if (!tables.some((t) => db.prepare(`SELECT 1 FROM "${t}"`).get())) break;
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").get()) db.exec('DELETE FROM sqlite_sequence');
  db.pragma('foreign_keys = ON');
};

const build = ({ seeded, plugins }) => {
  const db = new Database(':memory:');
  try {
    quiet(() => require('../db/bootstrap').bootstrap(db));
    if (!seeded) emptyEveryTable(db);
    if (plugins.length) {
      const { applyPluginSchema } = require('../plugins/sdk/testing');
      quiet(() => plugins.forEach((id) => applyPluginSchema(db, id)));
    }
    return db.serialize();
  } finally {
    db.close();
  }
};

const buffers = new Map();

/** The template bytes for a variant: memo, then the disk cache, then built here and written atomically (rule 4). */
function templateBuffer({ seeded = false, plugins = [] } = {}) {
  const sorted = [...new Set(plugins)].sort();
  const name = templateFileName({ seeded, plugins: sorted });
  if (buffers.has(name)) return buffers.get(name);
  const file = path.join(CACHE_DIR, name);
  let buffer;
  try { buffer = fs.readFileSync(file); } catch { /* cold cache: build */ }
  if (!buffer) {
    // Built in a child: the bootstrap re-reads module state (the direct channels…) a test may have set before its first testDb().
    try {
      execFileSync(process.execPath, ['--require', path.join(__dirname, 'setup', 'isolateDefaultDb.js'), '-e',
        `const t = require(${JSON.stringify(__filename)}); t.publish(${JSON.stringify(file)}, t.build(${JSON.stringify({ seeded, plugins: sorted })}));`], { stdio: 'ignore' });
      buffer = fs.readFileSync(file);
    } catch {
      buffer = build({ seeded, plugins: sorted }); // read-only checkout: no file to hand over
    }
  }
  buffers.set(name, buffer);
  return buffer;
}

/** Temp name + rename: a reader never sees half a file; racing writers write the same bytes. Other keys' files go. */
function publish(file, buffer) {
  const dir = path.dirname(file);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, file);
    const stem = (f) => f.replace(/(-[0-9a-f]{16})?\.db$/, '');
    const mine = path.basename(file);
    for (const f of fs.readdirSync(dir)) {
      if (f === mine || f.endsWith('.tmp')) continue;
      if (f.split('-')[0] !== mine.split('-')[0] || stem(f) === stem(mine)) fs.rmSync(path.join(dir, f), { force: true });
    }
  } catch { /* read-only checkout: the in-process buffer serves */ }
}

/** A new private in-memory handle on the real schema (rules 1-3). */
function testDb({ seeded = false, plugins = [] } = {}) {
  const db = new Database(templateBuffer({ seeded, plugins }));
  require('../db/bootstrap');
  require('../domains/reservations/utils/stayWriteTrail').install(db);
  require('../shared/statementCache').install(db);
  return db;
}

// ---- Row seeders (rule 7): raw rows, only what the schema requires -------------------------------------------------

const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;

/** Generic object → INSERT. Returns the new row id (`lastInsertRowid`). */
function insertRow(db, table, row = {}) {
  const cols = Object.keys(row);
  if (!cols.length) return Number(db.prepare(`INSERT INTO ${ident(table)} DEFAULT VALUES`).run().lastInsertRowid);
  const sql = `INSERT INTO ${ident(table)} (${cols.map(ident).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  return Number(db.prepare(sql).run(...cols.map((c) => row[c])).lastInsertRowid);
}

let serial = 0;
const next = () => { serial += 1; return serial; };

/** The `app_settings` row 1 (a bare copy holds none). A seeded copy already has it: pass the changes to `UPDATE` instead. */
function settings(db, over = {}) {
  const exists = db.prepare('SELECT 1 FROM app_settings WHERE id = 1').get();
  if (!exists) return insertRow(db, 'app_settings', { id: 1, ...over });
  const cols = Object.keys(over);
  if (cols.length) db.prepare(`UPDATE app_settings SET ${cols.map((c) => `${ident(c)} = ?`).join(', ')} WHERE id = 1`).run(...cols.map((c) => over[c]));
  return 1;
}

const property = (db, over = {}) => insertRow(db, 'properties', { name: `Logement ${next()}`, ...over });

const client = (db, over = {}) => {
  const n = next();
  return insertRow(db, 'clients', { firstName: `Prénom${n}`, lastName: `Nom${n}`, ...over });
};

const option = (db, over = {}) => insertRow(db, 'options', { title: `Option ${next()}`, ...over });

/** A stay: creates a property and a client when none is given; dates default to today + 30 for 3 nights (never a literal). */
function reservation(db, over = {}) {
  const { todayIso } = require('../shared/localDate');
  const { addDaysToIsoDate } = require('../shared/dateDays');
  const { propertyId, clientId, startDate = addDaysToIsoDate(todayIso(), 30), ...rest } = over;
  return insertRow(db, 'reservations', {
    propertyId: propertyId ?? property(db),
    clientId: clientId ?? client(db),
    startDate,
    endDate: addDaysToIsoDate(startDate, 3),
    ...rest,
  });
}

module.exports = { build, testDb, insertRow, settings, property, client, reservation, option, templateBuffer, templateFileName, coreKey, pluginKey, publish, CACHE_DIR };
