/**
 * The published read views (specs/tech/owner-read-views.md): the persistence layer's own, and the boot step that drops every
 * `read_` view and creates the ones every owner publishes (`domains/<domain>/models/readViews.js`, same `{ name, sql }` shape).
 * A view is a plain projection of one table the owner holds; `docs:check` (rule 11) refuses any other form.
 */
const fs = require('fs');
const path = require('path');

const DOMAINS_DIR = path.join(__dirname, '..', 'domains');

/** The views of the tables persistence owns: the migrations ledger. */
const persistenceViews = [
  { name: 'read_migrations', sql: 'SELECT name FROM migrations' },
];

/** Every published view: persistence's, then each domain's `models/readViews.js` that exists. */
function publishedViews() {
  const out = [...persistenceViews];
  for (const domain of fs.readdirSync(DOMAINS_DIR).sort()) {
    const file = path.join(DOMAINS_DIR, domain, 'models', 'readViews.js');
    if (fs.existsSync(file)) out.push(...require(file).views);
  }
  return out;
}

/** Drops every view whose name starts with `read_`. Run before the migrations: SQLite refuses a table rebuild or a column drop on a table a view reads. */
function dropReadViews(db) {
  const stale = db.prepare("SELECT name FROM sqlite_master WHERE type = 'view' AND name LIKE 'read\\_%' ESCAPE '\\'").all();
  for (const { name } of stale) db.exec(`DROP VIEW "${name}"`);
}

/** Creates the published views, over a database that holds none. */
function createReadViews(db) {
  for (const { name, sql } of publishedViews()) db.exec(`CREATE VIEW "${name}" AS ${sql}`);
}

/**
 * Compiles every published view. SQLite accepts a view over a missing column: the boot calls this so it stops on such a view
 * instead of the first read failing. Tests building a partial schema skip it.
 */
function compileReadViews(db) {
  for (const { name } of publishedViews()) db.prepare(`SELECT * FROM "${name}" LIMIT 0`);
}

/**
 * Creates every published view in the temp schema, which stays writable on a read-only handle, over the whole table: for a script
 * reading a copy of a database of any age, whose tables may lack a column a view lists.
 */
function createTempReadViews(db) {
  for (const { name, sql } of publishedViews()) {
    const table = sql.replace(/\s+/g, ' ').match(/ FROM (\w+)$/)[1];
    db.exec(`CREATE TEMP VIEW IF NOT EXISTS "${name}" AS SELECT * FROM ${table}`);
  }
}

/**
 * Drops every `read_` view and creates the published ones, in one transaction: a changed view is live at the next start and a
 * removed one disappears (rule 4). Idempotent.
 * @param {import('better-sqlite3').Database} db
 */
function refreshReadViews(db) {
  db.transaction(() => {
    dropReadViews(db);
    createReadViews(db);
  }).immediate();
}

module.exports = { persistenceViews, publishedViews, dropReadViews, createReadViews, compileReadViews, createTempReadViews, refreshReadViews };
