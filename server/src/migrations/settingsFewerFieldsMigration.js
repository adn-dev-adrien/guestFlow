/**
 * The boot migration of specs/settings/settings-fewer-fields.md (rules 18 and 24): the plugin settings nobody reads any more are deleted, the
 * « TVA des ventes hors séjour » of the hourly resources is dropped only when no rate would change, and the columns nobody reads are dropped.
 *
 * Every step is idempotent. The setting of rule 18 is refused (kept, logged with the resources concerned) rather than changing a rate.
 * The column drop waits for the update helper's verdict, like `dropLegacySettingsColumns.js`: the previous release names these columns in
 * its `read_*` views, so a release the helper may still roll back leaves them alone; `dropWhenVerified` runs the drop in the live process.
 */
const migrationLedger = require('../db/migrationLedger');
const { raiseSchemaFloor } = require('../db/schemaFloor');
const { getAppVersion } = require('../domains/settings/utils/appVersion');
const { isValidVersion } = require('../shared/semver');
const { thisReleaseAwaitsVerification } = require('../domains/settings/utils/updateVerification');
const { classifyOptions } = require('../domains/emails/utils/stayContentContext');
const arrivalFactsModel = require('../domains/reservations/models/propertyArrivalFactsModel');

const COLUMNS_DROPPED = 'settings_fewer_fields_columns_dropped_v1';

// [plugin, key]: settings whose value no code reads (rules 21, 24).
const RETIRED_PLUGIN_KEYS = [
  ['google-vacation-rentals', 'fullResendHour'],
  ['guest-app', 'estatePosition'], ['guest-app', 'arrivalName'], ['guest-app', 'arrivalPosition'], ['guest-app', 'arrivalGooglePlaceId'],
];

// table → columns nobody reads (rule 24, after the greps of the spec).
const DROPPED_COLUMNS = {
  app_settings: ['poolSeasonStart', 'poolSeasonEnd'],
  properties: ['hasFilterCoffeeMaker', 'hasWifi'],
  resources: ['hourlyDegressiveTiers', 'minimumUsageMinutes'],
};

// Rule 22 — [column, option role the e-mails read]; the columns stay until every flag is empty, a later release drops them.
const INCLUDED_FLAGS = [['cleaningIncluded', 'cleaning'], ['towelsProvided', 'towels'], ['bedLinenProvided', 'bedLinen']];

const DEFAULT_OUTSIDE_VAT_RATE = 20;

// Rule 23 — the « Durée minimale » is the one field: the step of the start times and the shortest session. Folded once, before the minimum is dropped.
const MINIMUM_FOLDED = 'settings_fewer_fields_minimum_folded_v1';

// Rule 16 — a property whose « Wifi dans le logement » switch was off said it has no network: its network name and password are cleared once.
const WIFI_CLEARED = 'settings_fewer_fields_wifi_cleared_v1';

// Rule 20 — the Soliomap address lost its default: an install that had the guest app and never typed one keeps the address it was using.
const SOLIOMAP_KEPT = 'settings_fewer_fields_soliomap_kept_v1';
const SOLIOMAP_FORMER_DEFAULT = 'https://map.domainesolio.com';

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const columnsOf = (db, table) => (hasTable(db, table) ? db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name) : []);

function retirePluginKeys(db) {
  if (!hasTable(db, 'plugin_settings')) return 0;
  const del = db.prepare('DELETE FROM plugin_settings WHERE plugin_id = ? AND key = ?');
  return RETIRED_PLUGIN_KEYS.reduce((n, [plugin, key]) => n + del.run(plugin, key).changes, 0);
}

/**
 * Rule 18 — the setting goes when the class rate already wins, or when it equals the 20 % the sales fall back on; otherwise it stays, and the
 * resources sold outside a stay without a class rate are named. → `{ dropped }` or `{ kept, resources }`.
 */
function retireOutsideVatSetting(db) {
  if (!hasTable(db, 'plugin_settings')) return { dropped: false };
  const row = db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'hourly-resources' AND key = 'standaloneVatRate'").get();
  if (!row) return { dropped: false };
  const classRate = hasTable(db, 'vat_external_rates') ? db.prepare("SELECT rate FROM vat_external_rates WHERE vatClass = 'resources'").get() : null;
  const text = String(row.value ?? '').trim().replace(',', '.');
  const stored = /^\d{1,3}(\.\d{1,2})?$/.test(text) && Number(text) <= 100 ? Number(text) : DEFAULT_OUTSIDE_VAT_RATE;
  if (classRate || stored === DEFAULT_OUTSIDE_VAT_RATE) {
    db.prepare("DELETE FROM plugin_settings WHERE plugin_id = 'hourly-resources' AND key = 'standaloneVatRate'").run();
    return { dropped: true };
  }
  const resources = columnsOf(db, 'resources').includes('sellableExternally')
    ? db.prepare('SELECT name FROM resources WHERE sellableExternally = 1 ORDER BY name').all().map((r) => r.name) : [];
  console.error(`[migration:settings-fewer-fields] « TVA des ventes hors séjour » (${stored} %) kept: no « Taux client extérieur » is typed for the resources class`
    + `${resources.length ? `, used by ${resources.join(', ')}` : ''}. Type it in the catalogue, the setting goes at the next start.`);
  return { kept: true, resources };
}

/** Rule 23 — `slotDuration` takes the larger of the step and the minimum; once, so a step lowered afterwards stays lowered. → rows changed. */
function foldMinimumIntoSlot(db) {
  if (!columnsOf(db, 'resources').includes('minimumUsageMinutes') || migrationLedger.isRecorded(db, MINIMUM_FOLDED)) return 0;
  const { changes } = db.prepare('UPDATE resources SET slotDuration = minimumUsageMinutes WHERE minimumUsageMinutes > slotDuration').run();
  migrationLedger.record(db, MINIMUM_FOLDED);
  return changes;
}

/** Rule 16 — the name and password of the network of a property without Wi-Fi are cleared through the arrival-facts model, once. → properties cleared. */
function clearWifiOfSwitchedOff(db) {
  if (!columnsOf(db, 'properties').includes('hasWifi') || !hasTable(db, 'property_arrival_facts') || migrationLedger.isRecorded(db, WIFI_CLEARED)) return 0;
  const facts = arrivalFactsModel.buildModel(db);
  const rows = db.prepare(`SELECT p.id, p.name FROM properties p JOIN property_arrival_facts f ON f.propertyId = p.id
    WHERE p.hasWifi = 0 AND (COALESCE(f.wifiName, '') != '' OR COALESCE(f.wifiPasswordEncrypted, '') != '')`).all();
  for (const row of rows) {
    facts.save(row.id, { wifiName: '', wifiPassword: '' });
    console.log(`[migration:settings-fewer-fields] ${row.name}: no Wi-Fi in the property, its network name and password are cleared`);
  }
  migrationLedger.record(db, WIFI_CLEARED);
  return rows.length;
}

function keepSoliomapAddress(db) {
  if (!hasTable(db, 'plugin_settings') || !hasTable(db, 'plugins') || migrationLedger.isRecorded(db, SOLIOMAP_KEPT)) return false;
  const installed = db.prepare("SELECT 1 FROM plugins WHERE id = 'guest-app'").get();
  const typed = db.prepare("SELECT 1 FROM plugin_settings WHERE plugin_id = 'guest-app' AND key = 'soliomapUrl'").get();
  if (installed && !typed) db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('guest-app', 'soliomapUrl', ?)").run(SOLIOMAP_FORMER_DEFAULT);
  migrationLedger.record(db, SOLIOMAP_KEPT);
  return Boolean(installed && !typed);
}

/**
 * Rule 22 — a stored « included » answer that says what the options say is emptied, so the options alone decide from then on; one that differs is
 * left in force (the readers still prefer it, the e-mails say what they said) and named in the log. No option is ever written: offering one changes money.
 * Run at each boot; idempotent. → `[{ property, flag, said, options }]` for the answers that differ.
 */
function settleIncludedFlags(db) {
  const have = columnsOf(db, 'properties');
  const flags = INCLUDED_FLAGS.filter(([column]) => have.includes(column));
  if (flags.length === 0 || !hasTable(db, 'property_option_defaults') || !hasTable(db, 'options')) return [];
  const optionMeta = Object.fromEntries(db.prepare('SELECT id, title, seedKey, category, autoOptionType, displayToClient FROM options').all().map((o) => [o.id, o]));
  const defaultsOf = db.prepare('SELECT optionId, offered FROM property_option_defaults WHERE propertyId = ?');
  const differing = [];
  db.transaction(() => {
    for (const property of db.prepare(`SELECT id, name, ${flags.map(([column]) => column).join(', ')} FROM properties`).all()) {
      const included = classifyOptions([], { defaults: defaultsOf.all(property.id), optionMeta }).included;
      for (const [column, role] of flags) {
        if (property[column] == null) continue;
        const said = Number(property[column]) === 1;
        if (said === included.has(role)) db.prepare(`UPDATE properties SET ${column} = NULL WHERE id = ?`).run(property.id);
        else differing.push({ property: property.name, flag: column, said, options: included.has(role) });
      }
    }
  })();
  const text = (included) => (included ? 'included' : 'not included');
  for (const d of differing) {
    console.error(`[migration:settings-fewer-fields] ${d.property}: ${d.flag} says ${text(d.said)}, the options say ${text(d.options)}; the stored answer stays in force.`);
  }
  return differing;
}

/** Drops the listed columns that still exist, once the helper has verified this release. */
function dropColumns(db, { awaiting = thisReleaseAwaitsVerification } = {}) {
  const present = Object.entries(DROPPED_COLUMNS).flatMap(([table, columns]) => {
    const have = columnsOf(db, table);
    return columns.filter((column) => have.includes(column)).map((column) => [table, column]);
  });
  if (present.length === 0 || migrationLedger.isRecorded(db, COLUMNS_DROPPED)) return { dropped: 0 };
  if (awaiting()) return { dropped: 0, deferred: true };
  // All or nothing, like dropLegacySettingsColumns: a column SQLite refuses to drop (a view still names it) rolls back the others, so the schema floor
  // is raised only on a database where every column is gone.
  try {
    db.transaction(() => {
      for (const [table, column] of present) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
      migrationLedger.record(db, COLUMNS_DROPPED);
      // An older release names the dropped columns in its views and cannot boot on this database. A dev tree has no version to floor.
      if (isValidVersion(getAppVersion())) raiseSchemaFloor(db, getAppVersion());
    })();
  } catch (err) {
    console.error(`[migration:settings-fewer-fields] nothing dropped: ${err.message}`);
    return { dropped: 0 };
  }
  console.log(`[migration:settings-fewer-fields] ${present.length} columns dropped`);
  return { dropped: present.length };
}

function run(db, options = {}) {
  retirePluginKeys(db);
  retireOutsideVatSetting(db);
  keepSoliomapAddress(db);
  settleIncludedFlags(db);
  foldMinimumIntoSlot(db);
  clearWifiOfSwitchedOff(db);
  return dropColumns(db, options);
}

/** After the boot: runs the deferred drop once the helper has verified this release. A release rolled back is stopped before that. */
function dropWhenVerified(db, { awaiting = thisReleaseAwaitsVerification, everyMs = 3000 } = {}) {
  if (!dropColumns(db, { awaiting }).deferred) return null;
  const timer = setInterval(() => {
    try {
      if (!dropColumns(db, { awaiting }).deferred) clearInterval(timer);
    } catch (err) {
      clearInterval(timer);
      console.error(`[migration:settings-fewer-fields] nothing dropped: ${err.message}`);
    }
  }, everyMs);
  timer.unref();
  return timer;
}

module.exports = {
  run, dropColumns, dropWhenVerified, retirePluginKeys, retireOutsideVatSetting, keepSoliomapAddress, foldMinimumIntoSlot, clearWifiOfSwitchedOff, settleIncludedFlags, DROPPED_COLUMNS, RETIRED_PLUGIN_KEYS, COLUMNS_DROPPED, SOLIOMAP_KEPT, MINIMUM_FOLDED, WIFI_CLEARED,
};
