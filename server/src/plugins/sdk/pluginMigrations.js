/**
 * A plugin's own tables (specs/plugins/plugins-phase-1-sdk.md rule 6). Each migration runs once, in a
 * transaction, and is recorded in the core `migrations` ledger as `plugin:<id>:<name>`. Every `up`
 * must be idempotent: on a database that predates the plugin module the tables already exist and the
 * first run only records the ledger row.
 */

const ledger = require('../../utils/migrationLedger');

const ledgerName = (pluginId, name) => `plugin:${pluginId}:${name}`;

function runPluginMigrations(db, pluginId, migrations) {
  let ran = 0;
  migrations.forEach(({ name, up }) => {
    if (ledger.isRecorded(db, ledgerName(pluginId, name))) return;
    db.transaction(() => {
      up(db);
      ledger.record(db, ledgerName(pluginId, name));
    })();
    ran += 1;
  });
  return ran;
}

function forgetPluginMigrations(db, pluginId) {
  return ledger.forgetPrefix(db, ledgerName(pluginId, ''));
}

module.exports = { runPluginMigrations, forgetPluginMigrations, ledgerName };
