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
const { roleOf } = require('../domains/emails/utils/stayContentContext');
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
  properties: ['hasFilterCoffeeMaker', 'hasWifi', 'cleaningIncluded', 'towelsProvided', 'bedLinenProvided'],
  resources: ['hourlyDegressiveTiers', 'minimumUsageMinutes'],
};

// Rule 22 — what a property includes is what its options say: [column, option role the e-mails read, pending fact that asked it].
const INCLUDED_FLAGS = [['cleaningIncluded', 'cleaning', 'cleaning'], ['towelsProvided', 'towels', 'towels'], ['bedLinenProvided', 'bedLinen', 'linen']];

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
 * Rule 22 — a stored « included » that the options do not say is carried onto an option of that property (« Inclus par défaut » and « Offert »),
 * so the e-mails say the same after as before. What cannot be carried without changing a price or inventing an option stays in its column:
 * an « included » with no option of that kind on the property, a « not included » while an option says it is. → `[{ property, flag, why }]`.
 */
function carryIncludedFlags(db) {
  const have = columnsOf(db, 'properties');
  const flags = INCLUDED_FLAGS.filter(([column]) => have.includes(column));
  if (flags.length === 0 || !hasTable(db, 'property_option_defaults') || !hasTable(db, 'options')) return [];
  const options = db.prepare('SELECT id, title, seedKey, category, autoOptionType, displayToClient, archivedAt FROM options').all();
  const roles = new Map(options.map((o) => [o.id, roleOf(o)]));
  const sellable = (o) => !o.archivedAt && o.displayToClient !== 0;
  const defaultsOf = db.prepare('SELECT optionId, offered FROM property_option_defaults WHERE propertyId = ?');
  const applicableOf = db.prepare('SELECT optionId FROM property_options WHERE propertyId = ?');
  const offer = db.prepare(`INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)
    ON CONFLICT(propertyId, optionId) DO UPDATE SET offered = 1`);
  const unresolved = [];
  db.transaction(() => {
    for (const property of db.prepare(`SELECT id, name, ${flags.map(([column]) => column).join(', ')} FROM properties`).all()) {
      const defaults = defaultsOf.all(property.id);
      const applicable = applicableOf.all(property.id).map((r) => r.optionId);
      for (const [column, role] of flags) {
        if (property[column] == null) continue;
        const said = Number(property[column]) === 1;
        const included = defaults.some((d) => Number(d.offered) === 1 && roles.get(d.optionId) === role);
        if (said === included) continue;
        const ofRole = options.filter((o) => roles.get(o.id) === role && sellable(o));
        const target = said && (ofRole.find((o) => defaults.some((d) => d.optionId === o.id)) || ofRole.find((o) => applicable.includes(o.id)));
        if (target) {
          offer.run(property.id, target.id);
          defaults.push({ optionId: target.id, offered: 1 });
        } else {
          unresolved.push({ property: property.name, flag: column, why: said ? 'no option of that kind on the property' : 'an option includes it by default' });
        }
      }
    }
  })();
  for (const u of unresolved) {
    console.error(`[migration:settings-fewer-fields] ${u.property}: ${u.flag} kept (${u.why}); the three columns stay until it is settled in the options.`);
  }
  return unresolved;
}

/** The pending facts that asked for the removed answers go: the options say it (rule 22). */
function clearPendingAnswers(db) {
  if (!columnsOf(db, 'properties').includes('pendingFacts')) return 0;
  const gone = new Set(INCLUDED_FLAGS.map(([, , fact]) => fact));
  const update = db.prepare('UPDATE properties SET pendingFacts = ? WHERE id = ?');
  let changed = 0;
  for (const row of db.prepare("SELECT id, pendingFacts FROM properties WHERE pendingFacts != ''").all()) {
    const kept = row.pendingFacts.split(',').map((f) => f.trim()).filter((f) => f && !gone.has(f)).join(',');
    if (kept !== row.pendingFacts) { update.run(kept, row.id); changed += 1; }
  }
  return changed;
}

/** Drops the listed columns that still exist, once the helper has verified this release. */
function dropColumns(db, { awaiting = thisReleaseAwaitsVerification } = {}) {
  const present = Object.entries(DROPPED_COLUMNS).flatMap(([table, columns]) => {
    const have = columnsOf(db, table);
    return columns.filter((column) => have.includes(column)).map((column) => [table, column]);
  });
  if (present.length === 0 || migrationLedger.isRecorded(db, COLUMNS_DROPPED)) return { dropped: 0 };
  if (awaiting()) return { dropped: 0, deferred: true };
  if (carryIncludedFlags(db).length) return { dropped: 0, kept: true };
  let dropped = 0;
  db.transaction(() => {
    for (const [table, column] of present) {
      try {
        db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
        dropped += 1;
      } catch (err) {
        console.error(`[migration:settings-fewer-fields] ${table}.${column} not dropped: ${err.message}`);
      }
    }
    if (dropped === present.length) {
      migrationLedger.record(db, COLUMNS_DROPPED);
      // An older release names the dropped columns in its views and cannot boot on this database. A dev tree has no version to floor.
      if (isValidVersion(getAppVersion())) raiseSchemaFloor(db, getAppVersion());
    }
  })();
  if (dropped) console.log(`[migration:settings-fewer-fields] ${dropped} columns dropped`);
  return { dropped };
}

function run(db, options = {}) {
  retirePluginKeys(db);
  retireOutsideVatSetting(db);
  keepSoliomapAddress(db);
  carryIncludedFlags(db);
  clearPendingAnswers(db);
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
  run, dropColumns, dropWhenVerified, retirePluginKeys, retireOutsideVatSetting, keepSoliomapAddress, foldMinimumIntoSlot, clearWifiOfSwitchedOff, carryIncludedFlags, clearPendingAnswers, DROPPED_COLUMNS, RETIRED_PLUGIN_KEYS, COLUMNS_DROPPED, SOLIOMAP_KEPT, MINIMUM_FOLDED, WIFI_CLEARED,
};
