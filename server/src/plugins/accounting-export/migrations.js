/**
 * The plugin's one-shot copy of its legacy `app_settings` columns into its own settings
 * (specs/tech/architecture-boundaries.md rule 7; specs/plugins/plugins-phase-2-hosts.md rules 19, 28).
 */

const { PLUGIN_ID, KEYS } = require('./settings');

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const tableColumns = (db, name) => new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));

// Rules 19, 28 — the four settings used to be `app_settings` columns. Copied once, when the plugin
// key is still empty; empty values are skipped. The old columns stay in place, unread.
function copySettingsFromAppSettings(db) {
  if (!hasTable(db, 'app_settings') || !hasTable(db, 'plugin_settings')) return;
  const cols = tableColumns(db, 'app_settings');
  const keys = KEYS.filter((key) => cols.has(key));
  if (keys.length === 0) return;
  const row = db.prepare(`SELECT ${keys.join(', ')} FROM app_settings WHERE id = 1`).get();
  if (!row) return;
  const insert = db.prepare('INSERT OR IGNORE INTO plugin_settings (plugin_id, key, value) VALUES (?, ?, ?)');
  keys.forEach((key) => {
    const value = row[key];
    if (value === null || value === undefined || String(value) === '') return;
    insert.run(PLUGIN_ID, key, String(value));
  });
}

const MIGRATIONS = [{ name: 'settings_from_app_settings_v1', up: copySettingsFromAppSettings }];

module.exports = { MIGRATIONS, copySettingsFromAppSettings };
