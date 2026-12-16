/**
 * The plugin's own copy of its two legacy `app_settings` columns, and the erasure that puts them back
 * (specs/tech/architecture-boundaries.md rule 7; specs/plugins/plugins-phase-2-hosts.md rules 25, 27-28).
 */

const sdk = require('../sdk');
const { PLUGIN_ID } = require('./settings');

// The app_settings columns the values lived in until v3.8; they stay in place, unread.
const LEGACY_COLUMNS = ['requireTermsAcceptance', 'lastSeenPluginVersion'];

const legacyColumns = (db) => new Set(db.prepare('PRAGMA table_info(read_app_settings)').all().map((c) => c.name));

/**
 * The plugin's own copy of its two app_settings columns (rule 28). Runs once per install: a value
 * already in plugin_settings wins, an empty one is not copied.
 */
function copyFromAppSettings(db) {
  const cols = legacyColumns(db);
  const row = db.prepare('SELECT * FROM read_app_settings WHERE id = 1').get() || {};
  const insert = db.prepare('INSERT OR IGNORE INTO plugin_settings (plugin_id, key, value) VALUES (?, ?, ?)');
  LEGACY_COLUMNS.forEach((col) => {
    if (!cols.has(col)) return;
    const value = row[col];
    if (value === null || value === undefined || value === '') return;
    insert.run(PLUGIN_ID, col, String(value));
  });
}

/**
 * The erasure also resets the legacy columns: the purge forgets the plugin's migrations, so a
 * reinstall runs the copy again and would otherwise bring the erased values back.
 */
function resetLegacyColumns(db) {
  sdk.core.settings.resetLegacyColumns(db, { requireTermsAcceptance: 1, lastSeenPluginVersion: '' });
}

module.exports = { copyFromAppSettings, resetLegacyColumns };
