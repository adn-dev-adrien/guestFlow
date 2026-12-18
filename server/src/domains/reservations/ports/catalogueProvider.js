/**
 * CatalogueProvider — the lodging's catalogue as the pricing reads it (specs/pricing/pricing-components.md §3 rules 11, 48).
 *
 * Contract (plain functions over today's queries; `create(db)` binds them to a database):
 *   applicableOptions(propertyId)            the options sold at that lodging, each at its effective price and free units
 *   applicableResources(propertyId)          the resources of that lodging, each at its effective price and free minutes
 *   resourcePriceOverride(resourceId, propertyId) the lodging's own `property_resource_prices` row `{ price, freeMinutes }`, undefined when none
 *   optionPriceOverride(optionId, propertyId) the lodging's own `property_option_prices` row `{ price }`, undefined when none
 *   soldArticles(propertyId, reservationId)  `{ options, resources }`: the articles a stored stay holds lines of, at the lodging's effective price, linked
 *                                            to the lodging today or not — a sold line is kept, never dropped by a catalogue edit (rules 13, 74; owner OD1)
 *
 * The per-property override of an option exists once: in the SettingsProvider's `articles` adapter, which every price,
 * free unit and free minute here is read through. The resources query keeps its `property_resource_prices` join for the
 * shape of the rows it returns. `resourcePriceOverride` is the hourly booking's read of its own price row (SDK 2.30.0).
 */
const settingsProvider = require('./settingsProvider');
const settingsProviderModel = require('../models/settingsProviderModel');

const { prepared } = settingsProvider;

function getApplicableOptions(db, propertyId, { keep = null } = {}) {
  const pid = Number(propertyId);
  const options = prepared(db, 'SELECT * FROM read_options ORDER BY title').all();
  const linkedProperties = settingsProviderModel.listPropertyIdsByOption(db);
  const overrides = pid > 0 ? settingsProviderModel.listOptionPricesWithFreeUnits(db, pid) : new Map();
  return options
    .map((option) => {
      // Per-property price override (specs/options/per-property-option-prices.md): the effective unit price for
      // this property is the override row when present, else the option's base price. A schema without the
      // table keeps the base price. A row with price 0 is an explicit free. Same layering as the `articles` settings
      // (global = the option's own price, article = the lodging's row), read for the whole lodging at once.
      const override = settingsProvider.optionOverrideValues(overrides.get(Number(option.id)));
      return {
        ...option,
        price: Number((override?.price !== undefined ? override.price : option.price) || 0),
        // specs/pricing/tariff-recipes.md §3.9 rule 52bis — units included in the rate for this property.
        freeUnits: Math.max(0, Number(override?.freeUnits || 0)),
        propertyIds: linkedProperties.get(Number(option.id)) || [],
      };
    })
    // specs/options/option-property-scope.md §3.3: an option is applicable ONLY to the properties it's explicitly
    // linked to. No link = available nowhere (the legacy « empty = all » rule is removed).
    .filter((option) => option.propertyIds.includes(pid) || (keep && keep.has(Number(option.id))));
}

function getApplicableResources(db, propertyId, { keep = null } = {}) {
  let resources;
  try {
    resources = prepared(db, `
      SELECT r.*, prp.price as propertyPrice, prp.freeMinutes as propertyFreeMinutes
      FROM read_resources r
      LEFT JOIN read_property_resource_prices prp ON prp.resourceId = r.id AND prp.propertyId = ?
      ORDER BY r.name
    `).all(Number(propertyId));
  } catch (error) {
    if (!/no such table: (?:main\.|read_)?property_resource_prices/i.test(String(error?.message || ''))) {
      throw error;
    }
    resources = prepared(db, 'SELECT * FROM read_resources ORDER BY name').all();
  }
  // Applicability from the resource_properties pivot (a resource with no rows = global / all logements).
  let scopedByResource = null; // Map<resourceId, Set<propertyId>>
  try {
    scopedByResource = new Map();
    for (const row of prepared(db, 'SELECT resourceId, propertyId FROM read_resource_properties').all()) {
      if (!scopedByResource.has(row.resourceId)) scopedByResource.set(row.resourceId, new Set());
      scopedByResource.get(row.resourceId).add(Number(row.propertyId));
    }
  } catch {
    scopedByResource = null; // pivot absent (minimal test schema) → treat all as global
  }

  const provider = settingsProvider.create(db);
  return resources
    .map((resource) => {
      const settings = provider.for('articles', { propertyId: Number(propertyId), articleRef: { kind: 'resource', id: resource.id } });
      return {
        ...resource,
        price: Number(settings.price || 0),
        freeMinutes: Math.max(0, Number(settings.freeMinutes || 0)),
      };
    })
    .filter((resource) => {
      if (!scopedByResource || (keep && keep.has(Number(resource.id)))) return true;
      const scoped = scopedByResource.get(resource.id);
      return !scoped || scoped.size === 0 || scoped.has(Number(propertyId));
    });
}

// Rules 13, 74 (owner OD1 « sold lines kept ») — the articles of the lines a stored stay holds, whether the lodging still offers them or not.
function soldArticles(db, propertyId, reservationId) {
  const ids = (table, column) => {
    try {
      return new Set(prepared(db, `SELECT DISTINCT ${column} AS id FROM ${table} WHERE reservationId = ?`).all(Number(reservationId)).map((row) => Number(row.id)));
    } catch { return new Set(); }
  };
  const optionIds = ids('reservation_options', 'optionId');
  const resourceIds = ids('reservation_resources', 'resourceId');
  return {
    options: optionIds.size ? getApplicableOptions(db, propertyId, { keep: optionIds }).filter((option) => optionIds.has(Number(option.id))) : [],
    resources: resourceIds.size ? getApplicableResources(db, propertyId, { keep: resourceIds }).filter((resource) => resourceIds.has(Number(resource.id))) : [],
  };
}

function optionPriceOverride(db, optionId, propertyId) {
  // An option priced by moment has no per-property price (specs/options/option-day-evening-prices.md rule 4).
  const byMoment = settingsProviderModel.optionsPricedByMoment(db);
  let override;
  try {
    override = prepared(db, byMoment
      ? `SELECT p.price FROM read_property_option_prices p JOIN read_options o ON o.id = p.optionId WHERE p.optionId = ? AND p.propertyId = ? AND o.momentPricing != 1`
      : 'SELECT price FROM read_property_option_prices WHERE optionId = ? AND propertyId = ?')
      .get(optionId, Number(propertyId));
  } catch { override = undefined; }
  return override;
}

// The lodging's own price row of a resource `{ price, freeMinutes }`, undefined when none (the hourly booking prices with it).
function resourcePriceOverride(db, resourceId, propertyId) {
  let override;
  try {
    override = prepared(db, 'SELECT price, freeMinutes FROM read_property_resource_prices WHERE propertyId = ? AND resourceId = ?')
      .get(Number(propertyId), Number(resourceId));
  } catch { override = undefined; }
  return override;
}

function create(db) {
  return {
    applicableOptions: (propertyId) => getApplicableOptions(db, propertyId),
    applicableResources: (propertyId) => getApplicableResources(db, propertyId),
    optionPriceOverride: (optionId, propertyId) => optionPriceOverride(db, optionId, propertyId),
    resourcePriceOverride: (resourceId, propertyId) => resourcePriceOverride(db, resourceId, propertyId),
    soldArticles: (propertyId, reservationId) => soldArticles(db, propertyId, reservationId),
  };
}

module.exports = {
  create, getApplicableOptions, getApplicableResources, optionPriceOverride, resourcePriceOverride, soldArticles,
};
