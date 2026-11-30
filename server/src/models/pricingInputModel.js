/**
 * Pricing input loader — the one place the quote of a stay reads the database (specs/pricing/pricing-components.md §3 rules 1, 11).
 *
 * Contract: `load(input)` takes the engine input (the caller's `db` among it) and returns either the engine's refusal
 * `{ error, status }` (unknown lodging) or the same input completed with what the pure pipeline needs and used to fetch
 * itself, mid-way:
 *   property, vatRegime, vatRate, rules      the lodging, the VAT regime the sale falls under, its tariff rules
 *   settings                                 what each component is parameterised with, from the SettingsProvider
 *                                            (`settings.<nights|extraGuests|touristTax|stayClock|schedule|vat|articles>`,
 *                                            the tourist-tax `collector` of the platform among them): the steps read
 *                                            these, never the property row
 *   families                                 the article families live at this instant, by id (a plugin-owned one only
 *                                            while its plugin is live): the Articles head prices with these, not the registry
 *   optionsById, resourcesById               the lodging's catalogue (through the CatalogueProvider port)
 *   defaultOfferedOptionIds                  the options the lodging includes in the night rate
 *   billableBabyBeds                         the cots the stay bills (a stay stored before the supplement bills none)
 *   paymentLedger                            the PaymentLedger port bound to the database: SCHEDULE reads the money
 *                                            received (installments, split receipts) through it, as in PR A
 * Queries are the ones the engine ran inline, unchanged.
 */
const vatRegimeModel = require('./vatRegimeModel');
const { getApplicableOptions, getApplicableResources, soldArticles } = require('./ports/catalogueProvider');
const { create: createPaymentLedger } = require('./ports/paymentLedger');
const settingsProvider = require('./ports/settingsProvider');
const articles = require('../utils/pricing/articles');
const { isNamedChannel } = require('../utils/saleChannel');
const { resolveGlobalPlatformTaxRow } = require('../utils/platformTaxMode');
const { composeStay, composes: composesStay } = require('../utils/stayComposers');
const { findBabyBedOption, resolveBillableBabyBeds } = require('../utils/babyBedSupplement');

/**
 * What a composed stay hands the extras step (multi-property-stays rules 13, 15-17): `composedStay.optionProperties` names the properties that sell options, each
 * with the people placed there; `composedStay.mandatoryOptionIds` the stay-level options every such stay carries (added to the lines when the body left them out).
 * A property's catalogue keeps the articles a stored stay SOLD on it even when it no longer offers them (rules 13, 74: sold lines are kept). The mandatory lines are
 * the server's, whatever the body says: never offered, never a typed quantity — their count follows the option's own price type.
 * → null for any other stay.
 */
function composedStayOptions(db, composedStay, optionsById, selectedOptions, {
  bookingId = null, keepSold = false, leadId = null, babyBeds = 0,
} = {}) {
  if (!composedStay || !Array.isArray(composedStay.optionProperties)) return null;
  const optionsByProperty = new Map();
  const defaultOfferedByProperty = new Map();
  const optionProperties = composedStay.optionProperties.map((entry) => {
    const pid = Number(entry.propertyId);
    const withFreeUnits = (option) => (entry.freeUnits === false ? { ...option, freeUnits: 0 } : option);
    const catalogue = new Map(getApplicableOptions(db, pid).map((option) => [Number(option.id), withFreeUnits(option)]));
    if (keepSold && Number(bookingId) > 0) {
      soldOptionIdsOn(db, Number(bookingId), pid, Number(leadId) === pid).forEach((optionId) => {
        if (catalogue.has(optionId)) return;
        const sold = getApplicableOptions(db, pid, { keep: new Set([optionId]) }).find((option) => Number(option.id) === optionId);
        if (sold) catalogue.set(optionId, withFreeUnits(sold));
      });
    }
    optionsByProperty.set(pid, catalogue);
    defaultOfferedByProperty.set(pid, new Set(entry.defaultOfferedOptionIds || []));
    // Rule 16 — each property gates its cots on its own cot option (a booking stored with cots and no line for it predates the supplement).
    const cotOption = findBabyBedOption(Array.from(catalogue.values()));
    // Rule 32 — cots typed on the tile are this property's own count: they open the gate whatever the stay's total says.
    return { ...entry, billableBabyBeds: resolveBillableBabyBeds({ database: db, bookingId, option: cotOption, babyBeds: entry.cotsTyped ? entry.babyBeds : babyBeds }) };
  });
  const mandatory = (composedStay.mandatoryOptionIds || []).map(Number);
  const stayOptions = mandatory.length
    ? db.prepare(`SELECT * FROM options WHERE id IN (${mandatory.map(() => '?').join(',')})`).all(...mandatory).map((option) => ({ ...option, price: Number(option.price) || 0, freeUnits: 0, propertyIds: [] }))
    : [];
  const asked = Array.isArray(selectedOptions) ? selectedOptions : [];
  const present = new Set(asked.map((line) => Number(line.optionId)));
  const added = mandatory.filter((id) => !present.has(id)).map((optionId) => ({ optionId, quantity: 1, mandatory: true, offered: false }));
  // Rule 13 — the forfait is the stay's, not a property's: one unit of the option, never offered, no typed count, whatever the body carries.
  const forced = (line) => {
    const { propertyId: _p, cardNights: _n, cardPersons: _c, cardOccurrences: _o, ...kept } = line;
    return {
      ...kept, quantity: 1, mandatory: true, offered: false,
    };
  };
  return {
    optionsByProperty,
    defaultOfferedByProperty,
    stayOptions,
    optionProperties,
    selectedOptions: [...asked.map((line) => (mandatory.includes(Number(line.optionId)) ? forced(line) : line)), ...added],
  };
}

// The articles a stored stay sold on one property (a line naming none belongs to the fiche's own property: the lead).
function soldOptionIdsOn(db, reservationId, propertyId, isLead) {
  try {
    return db.prepare('SELECT DISTINCT optionId FROM reservation_options WHERE reservationId = ? AND (propertyId = ? OR (? = 1 AND propertyId IS NULL))')
      .all(reservationId, propertyId, isLead ? 1 : 0).map((row) => Number(row.optionId));
  } catch { return []; }
}

function load(input) {
  const {
    db,
    propertyId,
    startDate,
    bookingId,
    platform,
    babyBeds,
    bookingDate = null,
    kind: quoteKind = 'reservation',
  } = input;
  const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(propertyId);
  if (!property) {
    return { error: 'Logement non trouvé', status: 404 };
  }

  // Single global VAT rate (specs/accounting/single-vat-rate.md §4.1). The three quote keys
  // (vatPercentageAccommodation / Options / Resources) below keep their names but all carry
  // the same value, so downstream readers (devisPdf, accountingModel, PricingSummary)
  // continue working without a wider rename.
  // One VAT rate per sale, the one of the regime it was sold under (specs/accounting/vat-optional-mode.md rule 8):
  // a stored stay keeps its period, a new stay or a devis is priced under the regime in force today.
  const vatRegime = vatRegimeModel.forRow(db, {
    id: bookingId, kind: quoteKind, createdAt: bookingDate, startDate, newSale: !(Number(bookingId) > 0),
  });
  const vatRate = vatRegime.rate;

  const normalizedPlatform = String(platform || 'direct').toLowerCase();
  const provider = settingsProvider.create(db);
  const scope = { propertyId, platform: normalizedPlatform };
  const settings = Object.fromEntries(
    ['nights', 'extraGuests', 'touristTax', 'stayClock', 'schedule', 'vat', 'articles'].map((component) => [component, provider.for(component, scope)]),
  );
  const rules = settings.nights.tariff.rules;
  const optionsById = new Map(getApplicableOptions(db, propertyId).map((option) => [Number(option.id), option]));
  const resourcesById = new Map(getApplicableResources(db, propertyId).map((resource) => [Number(resource.id), resource]));
  // Rules 13, 74 (owner OD1 « sold lines kept », widened 2026-11-28, loop r2 R2-7) — EVERY quote of a stored stay (sale, statement, intake, discount, dates,
  // party) keeps the lines of an article its lodging no longer offers: the engine prices them from their snapshot instead of dropping them. A NEW line of such
  // an article is still refused by the sale pipelines (ARTICLE_NOT_OFFERED).
  // Only while the stay stays in the lodging it was sold in: moving it to another lodging re-applies that lodging's catalogue (rule 20 of reservation-save-keeps-pricing).
  let storedLodging = null;
  // A composed devis counts too (rule 17bis): its lead flip must not drop the lines it sold, whereas a plain devis follows the catalogue of its lodging.
  if (Number(bookingId) > 0 && (quoteKind === 'reservation' || composesStay(db, Number(bookingId)))) {
    try { storedLodging = db.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(Number(bookingId)); } catch { storedLodging = null; }
  }
  // A composed stay is filed under its lead property only (domain-privatization rule 17bis): a lead flip changes the filing, not what was sold.
  if (storedLodging && (Number(storedLodging.propertyId) === Number(propertyId) || composesStay(db, Number(bookingId)))) {
    const sold = soldArticles(db, propertyId, bookingId);
    sold.options.forEach((option) => { if (!optionsById.has(Number(option.id))) optionsById.set(Number(option.id), option); });
    sold.resources.forEach((resource) => { if (!resourcesById.has(Number(resource.id))) resourcesById.set(Number(resource.id), resource); });
  }
  // Rule 74 — on a sale an hourly line already sold keeps the hours it billed: free minutes granted since never re-judge it (a stay sold at 1 h billed
  // before « 1 h offerte » refused every later sale as « reduced »).
  const lockedResourceLines = input.storedStaySale && Array.isArray(input.lockedResourceLines)
    ? input.lockedResourceLines.map((line) => ({ ...line, soldFrozen: true }))
    : input.lockedResourceLines;
  // specs/options/per-property-default-options.md — options that are a property DEFAULT configured « offered »
  // (`property_option_defaults.offered = 1`) are INCLUDED in the night rate, not a one-off geste
  // commercial. When such a line is offered we tag it `includedInRate` so the summary renders « Comprise »
  // (at 0 €) instead of « Offert ». Guarded for minimal test DBs without the table.
  const defaultOfferedOptionIds = (() => {
    try {
      return new Set(
        db.prepare('SELECT optionId FROM property_option_defaults WHERE propertyId = ? AND offered = 1')
          .all(propertyId)
          .map((r) => Number(r.optionId)),
      );
    } catch { return new Set(); }
  })();
  // specs/options/baby-bed-supplement.md §3.3 — resolved ONCE, from the database: a booking already stored
  // with cots and no supplement line was sold before the supplement existed and bills 0 cot forever.
  const babyBedOption = findBabyBedOption(Array.from(optionsById.values()));
  const billableBabyBeds = resolveBillableBabyBeds({
    database: db, bookingId, option: babyBedOption, babyBeds,
  });

  // specs/reservations/domain-privatization.md — a plugin composes a stay that spans several properties (null for every other stay); its schedule
  // settings replace the lead property's (rule 20).
  const composedStay = composeStay(db, input);
  if (composedStay && composedStay.schedule) settings.schedule = { ...settings.schedule, ...composedStay.schedule };
  if (composedStay && composedStay.stayClock) settings.stayClock = { ...settings.stayClock, ...composedStay.stayClock };
  // specs/reservations/multi-property-stays.md rules 13, 15-17 — a composed stay sells its options property by property: each property's own catalogue, its own
  // defaults, and the stay-level articles (the mandatory « Forfait privatisation ») that no property offers.
  const composedOptions = composedStayOptions(db, composedStay, optionsById, input.selectedOptions, {
    bookingId, keepSold: Boolean(storedLodging), leadId: propertyId, babyBeds,
  });
  if (composedOptions) composedOptions.stayOptions.forEach((option) => optionsById.set(Number(option.id), option));

  return {
    ...input,
    ...(composedOptions ? { selectedOptions: composedOptions.selectedOptions, optionsByProperty: composedOptions.optionsByProperty, defaultOfferedByProperty: composedOptions.defaultOfferedByProperty } : {}),
    composedStay: composedOptions ? { ...composedStay, optionProperties: composedOptions.optionProperties } : composedStay,
    ...(lockedResourceLines !== input.lockedResourceLines ? { lockedResourceLines } : {}),
    property,
    vatRegime,
    vatRate,
    rules,
    optionsById,
    resourcesById,
    defaultOfferedOptionIds,
    settings,
    families: articles.liveFamilies(),
    billableBabyBeds,
    paymentLedger: createPaymentLedger(db),
  };
}

module.exports = { load, resolveGlobalPlatformTaxRow };
