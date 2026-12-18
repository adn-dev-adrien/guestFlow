/**
 * SQL moved out of server/src/domains/reservations/ports/settingsProvider.js (specs/tech/architecture-boundaries.md rule 6): the statements the pricing
 * settings layers read, one function per statement.
 */

// A statement is prepared once per database handle, on its first use, then reused: a quote reads the same few statements per
// article. A statement that fails to prepare (a table or column the schema lacks) is not kept, so it is retried as before.
const STATEMENTS = new WeakMap();
function prepared(db, sql) {
  let byHandle = STATEMENTS.get(db);
  if (!byHandle) { byHandle = new Map(); STATEMENTS.set(db, byHandle); }
  let statement = byHandle.get(sql);
  if (!statement) { statement = db.prepare(sql); byHandle.set(sql, statement); }
  return statement;
}

// A schema without the table or the column is a schema without the setting: the layer says nothing.
function rowOrUndefined(db, sql, ...params) {
  try { return prepared(db, sql).get(...params); } catch { return undefined; }
}

function findPropertyById(db, id) {
  return prepared(db, 'SELECT * FROM read_properties WHERE id = ?').get(id);
}

function listPricingRulesByPropertyId(db, id) {
  return prepared(db, 'SELECT * FROM read_pricing_rules WHERE propertyId = ? ORDER BY startDate').all(id);
}

function findDirectDepositEnabled(db) {
  return rowOrUndefined(db, 'SELECT directDepositEnabled FROM read_app_settings WHERE id = 1');
}

function findHourlyResourcesVatRate(db) {
  return rowOrUndefined(db, "SELECT value FROM plugin_settings WHERE plugin_id = 'hourly-resources' AND key = 'standaloneVatRate'");
}

function findHourlyResourcesPlugin(db) {
  return rowOrUndefined(db, "SELECT 1 AS present FROM plugins WHERE id = 'hourly-resources'");
}

function listVatExternalRates(db) {
  return require('../ports/payments').listVatExternalRates(db);
}

function findPlatformCommission(db, name) {
  return require('../ports/calendar').findPlatformCommission(db, name);
}

// Whether the handle's `options` table can be priced by moment (a minimal test schema cannot): asked once per handle.
const MOMENT_COLUMN = new WeakMap();
function optionsPricedByMoment(db) {
  if (!MOMENT_COLUMN.has(db)) {
    let present = false;
    try { present = db.prepare('PRAGMA table_info(options)').all().some((column) => column.name === 'momentPricing'); } catch { present = false; }
    MOMENT_COLUMN.set(db, present);
  }
  return MOMENT_COLUMN.get(db);
}

// Rule 4 of specs/options/option-day-evening-prices.md — an option priced by moment ignores the lodging's own price (`byMoment`; its free units stay).
// A subquery, not a JOIN: with bound parameters the JOIN picked a slow plan (measured 10x on a hot path).
function findOptionPriceWithFreeUnits(db, optionId, propertyId) {
  if (optionsPricedByMoment(db)) {
    return rowOrUndefined(db, `SELECT p.price, p.freeUnits, (SELECT o.momentPricing = 1 FROM read_options o WHERE o.id = p.optionId) AS byMoment
      FROM read_property_option_prices p WHERE p.optionId = ? AND p.propertyId = ?`, optionId, propertyId);
  }
  return rowOrUndefined(db, 'SELECT price, freeUnits FROM read_property_option_prices WHERE optionId = ? AND propertyId = ?', optionId, propertyId);
}

// The lodging's own price rows of every option, by option id — `findOptionPriceWithFreeUnits` for a whole lodging in one read
// (the first row per option wins, as `.get` returns it). A schema without the freeUnits column falls back to the price-only read.
function listOptionPricesWithFreeUnits(db, propertyId) {
  const byOption = new Map();
  const collect = (rows) => { for (const row of rows) if (!byOption.has(Number(row.optionId))) byOption.set(Number(row.optionId), row); };
  try {
    collect(prepared(db, optionsPricedByMoment(db)
      ? `SELECT p.optionId, p.price, p.freeUnits, (SELECT o.momentPricing = 1 FROM read_options o WHERE o.id = p.optionId) AS byMoment
        FROM read_property_option_prices p WHERE p.propertyId = ?`
      : 'SELECT optionId, price, freeUnits FROM read_property_option_prices WHERE propertyId = ?').all(propertyId));
    return byOption;
  } catch { /* no freeUnits column or no table: the price-only read below */ }
  try {
    collect(prepared(db, optionsPricedByMoment(db)
      ? `SELECT p.optionId, p.price, (SELECT o.momentPricing = 1 FROM read_options o WHERE o.id = p.optionId) AS byMoment
        FROM read_property_option_prices p WHERE p.propertyId = ?`
      : 'SELECT optionId, price FROM read_property_option_prices WHERE propertyId = ?').all(propertyId));
  } catch { /* no table: no override */ }
  return byOption;
}

function listPropertyIdsByOption(db) {
  const byOption = new Map();
  for (const row of prepared(db, 'SELECT optionId, propertyId FROM read_property_options ORDER BY propertyId').all()) {
    const key = Number(row.optionId);
    if (!byOption.has(key)) byOption.set(key, []);
    byOption.get(key).push(Number(row.propertyId));
  }
  return byOption;
}

function findOptionPrice(db, optionId, propertyId) {
  if (optionsPricedByMoment(db)) {
    return rowOrUndefined(db, `SELECT p.price, (SELECT o.momentPricing = 1 FROM read_options o WHERE o.id = p.optionId) AS byMoment
      FROM read_property_option_prices p WHERE p.optionId = ? AND p.propertyId = ?`, optionId, propertyId);
  }
  return rowOrUndefined(db, 'SELECT price FROM read_property_option_prices WHERE optionId = ? AND propertyId = ?', optionId, propertyId);
}

function findResourcePriceWithFreeMinutes(db, resourceId, propertyId) {
  return rowOrUndefined(db, 'SELECT price, freeMinutes FROM read_property_resource_prices WHERE resourceId = ? AND propertyId = ?', resourceId, propertyId);
}

function findPropertyMaxGuests(db, id) {
  return rowOrUndefined(db, 'SELECT maxGuests FROM read_properties WHERE id = ?', id);
}

function findArticlePrice(db, table, id) {
  return rowOrUndefined(db, `SELECT price FROM ${table} WHERE id = ?`, id);
}

module.exports = {
  prepared,
  optionsPricedByMoment,
  findPropertyById,
  listPricingRulesByPropertyId,
  findDirectDepositEnabled,
  findHourlyResourcesVatRate,
  findHourlyResourcesPlugin,
  listVatExternalRates,
  findPlatformCommission,
  findOptionPriceWithFreeUnits,
  findOptionPrice,
  listOptionPricesWithFreeUnits,
  listPropertyIdsByOption,
  findResourcePriceWithFreeMinutes,
  findPropertyMaxGuests,
  findArticlePrice,
};
