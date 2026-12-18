/**
 * Drops the `app_settings` columns the plugins moved into their own settings (specs/tech/prune-run-migrations.md rules 15-17) and the
 * `legacy_settings_seen` table of the rollback resync. Runs once on a database that still has them; a fresh one never does.
 *
 * Refuses (nothing dropped, error logged, boot goes on) when a column holds a value its plugin never took over: that value would be lost.
 */
const migrationLedger = require('../db/migrationLedger');
const { raiseSchemaFloor } = require('../db/schemaFloor');
const { getAppVersion } = require('../domains/settings/utils/appVersion');
const { isValidVersion } = require('../shared/semver');

const NAME = 'legacy_settings_columns_dropped_v1';

const sameKey = (pluginId, columns) => columns.map((column) => [column, pluginId, column]);

// [column, plugin, key]: where each legacy column's value lives now.
const LEGACY_COLUMNS = [
  ['meteoFranceApiKeyEncrypted', 'weather-alerts', 'apiKey'],
  ['googleCalendarId', 'google-calendar', 'calendarId'],
  ['googleOAuthRefreshTokenEncrypted', 'google-calendar', 'refreshToken'],
  ['googleOAuthConnectedEmail', 'google-calendar', 'connectedEmail'],
  ['googleOAuthConnectedAt', 'google-calendar', 'connectedAt'],
  ['googleCalendarSummary', 'google-calendar', 'calendarSummary'],
  ['googleLastSyncAt', 'google-calendar', 'lastSyncAt'],
  ['googleLastSyncOk', 'google-calendar', 'lastSyncOk'],
  ['googleLastSyncDetail', 'google-calendar', 'lastSyncDetail'],
  ...sameKey('linen', ['laundryWeekday', 'bedLinenStockSingle', 'bedLinenStockDouble', 'bedLinenStockBaby',
    'towelStockLarge', 'towelStockMedium', 'towelStockSmall', 'towelStockBathMat', 'towelStockBathrobe']),
  ...sameKey('accounting-export', ['defaultCommissionAccountNumber', 'vatRateCommission', 'cancellationCompensationAccount',
    'vatRateCancellationCompensation']),
  ...sameKey('website-booking', ['requireTermsAcceptance', 'lastSeenPluginVersion']),
  ...sameKey('neat', ['neatEnvironment', 'neatClientId', 'neatClientSecretEncrypted', 'neatSalesChannelId', 'neatSalesChannelLabel',
    'neatContractId', 'neatContractLabel', 'neatPaymentMethodId', 'neatPaymentMethodKind', 'neatPaymentMethodLabel',
    'neatFieldMappingJson', 'neatContractFieldsJson', 'neatMarginPercent']),
  ...sameKey('online-payment', ['qontoAccessTokenEncrypted', 'qontoRefreshTokenEncrypted', 'qontoTokenExpiresAt', 'qontoConnectionId',
    'qontoConnectionStatus', 'qontoConnectedAt', 'qontoEnvironment', 'qontoClientId', 'qontoClientSecretEncrypted',
    'qontoStagingTokenEncrypted', 'qontoWebhookSecretEncrypted', 'qontoLastCheckAt', 'qontoLastSuccessAt', 'qontoLastErrorAt',
    'qontoLastErrorCode', 'qontoLastErrorMessage', 'qontoLastErrorOrigin', 'qontoWebhookSubscriptionId', 'qontoWebhookCallbackUrl']),
];

// The ledger name of the copy that moved a plugin's columns into its settings. Once it ran, the plugin's settings are the truth and a
// missing key is a value the operator erased since (a disconnected Google account), not one that was never copied.
const copyMarker = (pluginId) => (pluginId === 'google-calendar' || pluginId === 'weather-alerts'
  ? 'plugin_settings_from_app_settings_v1' : `plugin:${pluginId}:settings_from_app_settings_v1`);

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

// What the column holds when nobody ever wrote it: its DEFAULT, read from the table itself.
const unwrittenValue = (dflt) => (dflt === null || dflt === 'NULL' ? '' : String(dflt).replace(/^'(.*)'$/, '$1'));

/** The legacy columns this database still has whose value is not the default, has no key in its plugin's settings and was never copied. */
function columnsWithoutCopy(db, present) {
  const copied = hasTable(db, 'plugin_settings') ? db.prepare('SELECT 1 FROM plugin_settings WHERE plugin_id = ? AND key = ?') : null;
  const row = db.prepare('SELECT * FROM app_settings WHERE id = 1').get() || {};
  return LEGACY_COLUMNS.filter(([column, pluginId, key]) => {
    const info = present.get(column);
    if (!info) return false;
    const value = row[column];
    if (value === null || value === undefined || String(value) === '' || String(value) === unwrittenValue(info.dflt_value)) return false;
    return !(copied && copied.get(pluginId, key)) && !migrationLedger.isRecorded(db, copyMarker(pluginId));
  }).map(([column]) => column);
}

function dropLegacySettingsColumns(db) {
  if (migrationLedger.isRecorded(db, NAME) || !hasTable(db, 'app_settings')) return { dropped: 0 };
  const present = new Map(db.prepare('PRAGMA table_info(app_settings)').all().map((c) => [c.name, c]));
  const legacy = LEGACY_COLUMNS.filter(([column]) => present.has(column)).map(([column]) => column);
  const hasSeen = hasTable(db, 'legacy_settings_seen');
  if (legacy.length === 0 && !hasSeen) return { dropped: 0 };

  const lost = columnsWithoutCopy(db, present);
  if (lost.length > 0) {
    console.error(`[migration:legacy-settings] nothing dropped: ${lost.join(', ')} hold a value with no copy in the plugin settings`);
    return { dropped: 0, lost };
  }
  db.transaction(() => {
    legacy.forEach((column) => db.exec(`ALTER TABLE app_settings DROP COLUMN ${column}`));
    db.exec('DROP TABLE IF EXISTS legacy_settings_seen');
    migrationLedger.record(db, NAME);
    // An older release names the dropped columns in its views and cannot boot on this database. A dev tree has no version to floor.
    if (isValidVersion(getAppVersion())) raiseSchemaFloor(db, getAppVersion());
  })();
  console.log(`[migration:legacy-settings] ${legacy.length} app_settings columns dropped`);
  return { dropped: legacy.length };
}

module.exports = { dropLegacySettingsColumns, LEGACY_COLUMNS, NAME };
