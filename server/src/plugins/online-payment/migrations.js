/**
 * The plugin's one-shot copy of its legacy `app_settings` columns into its own settings (specs/tech/architecture-boundaries.md rule 7;
 * specs/plugins/plugins-phase-3a-online-payment.md rules 13, 16), and the erasure that puts those columns back.
 */

const sdk = require('../sdk');
const { KEYS } = require('./settingsStore');

const id = 'online-payment';

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const tableColumns = (db, name) => new Set(db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name));

// Rule 13 — copied once, as stored: the five secrets keep their AES-256-GCM blobs (same key). Empty
// values are skipped; the old columns stay in place, unread.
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
    insert.run(id, key, String(value));
  });
}

// Rule 16 — the erasure forgets the copy migration, which reruns at the next install: the old columns
// must not hand the erased connection back.
function resetLegacyColumns(db) {
  sdk.core.settings.resetLegacyColumns(db, Object.fromEntries(KEYS.map((key) => [key, ''])));
}

const MIGRATIONS = [{ name: 'settings_from_app_settings_v1', up: copySettingsFromAppSettings }];

module.exports = { MIGRATIONS, copySettingsFromAppSettings, resetLegacyColumns };
