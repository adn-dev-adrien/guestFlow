/**
 * SQL moved out of server/scripts/bank-transactions-from-qonto-csv.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function createTablePluginSettings(db) {
  return db.exec(`CREATE TABLE IF NOT EXISTS plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', PRIMARY KEY (plugin_id, key))`);
}

function prepareInsertPluginSettings(db) {
  return db.prepare('INSERT INTO plugin_settings (plugin_id, key, value) VALUES (\'online-payment\', ?, ?) ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value');
}

module.exports = {
  createTablePluginSettings,
  prepareInsertPluginSettings,
};
