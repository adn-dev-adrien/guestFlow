/**
 * First seed of the `plugins` table (specs/plugins/plugins-phase-0-foundation.md §5, rules 10–12).
 *
 * A database that already holds a property or a reservation when the seed runs is an existing install: it gets the twelve
 * built-ins installed and active, so nothing disappears after the update. A fresh database gets none. The seed is recorded in
 * the `migrations` ledger and never runs twice, so an operator who later uninstalls everything is not re-seeded at the next
 * boot. It runs from `baselineSeeds`, before the read views exist: it reads the tables (specs/tech/owner-read-views.md, rule 7).
 */

const { SEEDED_ON_EXISTING_IDS } = require('../../domains/settings/utils/pluginCatalogue');
const migrationLedger = require('../../db/migrationLedger');

const SEED_MIGRATION = 'plugins_builtin_seed_v1';

function seedBuiltinPlugins(db) {
  if (migrationLedger.isRecorded(db, SEED_MIGRATION)) return false;
  const existing = db.prepare('SELECT 1 FROM properties LIMIT 1').get()
    || db.prepare('SELECT 1 FROM reservations LIMIT 1').get();
  const insert = db.prepare("INSERT OR IGNORE INTO plugins (id, enabled, source) VALUES (?, 1, 'bundled')");
  db.transaction(() => {
    if (existing) SEEDED_ON_EXISTING_IDS.forEach((id) => insert.run(id));
    migrationLedger.record(db, SEED_MIGRATION);
  })();
  return Boolean(existing);
}

module.exports = { seedBuiltinPlugins, SEED_MIGRATION };
