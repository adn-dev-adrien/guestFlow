/**
 * The published read views (specs/tech/owner-read-views.md): the persistence layer's own, and the boot step that drops every
 * `read_` view and creates the ones every owner publishes (`domains/<domain>/models/readViews.js`, same `{ name, sql }` shape).
 * A view is a plain projection of one table the owner holds; `docs:check` (rule 11) refuses any other form.
 */
const fs = require('fs');
const path = require('path');

const DOMAINS_DIR = path.join(__dirname, '..', 'domains');

/** The views of the tables persistence owns: the migrations ledger. */
const views = [
  { name: 'read_migrations', sql: 'SELECT name FROM migrations' },
];

/** Every published view: persistence's, then each domain's `models/readViews.js` that exists. */
function publishedViews() {
  const out = [...views];
  for (const domain of fs.readdirSync(DOMAINS_DIR).sort()) {
    const file = path.join(DOMAINS_DIR, domain, 'models', 'readViews.js');
    if (fs.existsSync(file)) out.push(...require(file).views);
  }
  return out;
}

/**
 * Drops every view whose name starts with `read_` and creates the published ones, in one transaction: a changed view is live
 * at the next start and a removed one disappears (rule 4). Idempotent.
 * @param {import('better-sqlite3').Database} db
 */
function refreshReadViews(db) {
  const published = publishedViews();
  db.transaction(() => {
    const stale = db.prepare("SELECT name FROM sqlite_master WHERE type = 'view' AND name LIKE 'read\\_%' ESCAPE '\\'").all();
    for (const { name } of stale) db.exec(`DROP VIEW "${name}"`);
    for (const { name, sql } of published) db.exec(`CREATE VIEW "${name}" AS ${sql}`);
  }).immediate();
}

module.exports = { views, publishedViews, refreshReadViews };
