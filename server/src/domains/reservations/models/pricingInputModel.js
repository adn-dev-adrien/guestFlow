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
const vatRegimeModel = require('../../settings/ports/vatRegime');
const { getApplicableOptions, getApplicableResources, soldArticles } = require('../ports/catalogueProvider');
const { create: createPaymentLedger } = require('../ports/paymentLedger');
const settingsProvider = require('../ports/settingsProvider');
const articles = require('../../pricing/utils/pricing/articles');
const { isNamedChannel, saleChannel } = require('../../catalogue/utils/saleChannel');
const { resolveGlobalPlatformTaxRow } = require('../../catalogue/utils/platformTaxMode');
const { composeStay, composes: composesStay } = require('../../catalogue/utils/stayComposers');
const { findBabyBedOption, resolveBillableBabyBeds } = require('../../catalogue/utils/babyBedSupplement');
const { buildStayWide, isStayWideEligible, TIMED_TYPES } = require('../utils/composedStayWide');
const { isCleaningOption } = require('../../pricing/utils/cleaningOption');
const sessionEquipment = require('../utils/sessionEquipment');
const { platformCleaningPriceOf } = require('./platformCleaningPriceModel');

const isBedLinenOption = (option) => Number(option.countsAsBedLinen || 0) === 1 && option.autoOptionType !== 'baby_bed';
const { groupOptionsByCategory } = require('../../catalogue/utils/optionGrouping');
const { isClientVisibleOption } = require('../../catalogue/utils/optionVisibility');

/**
 * What a composed stay hands the extras step (multi-property-stays rules 13, 15-17): `composedStay.optionProperties` names the properties that sell options, each
 * with the people placed there; `composedStay.mandatoryOptionIds` the stay-level options every such stay carries (added to the lines when the body left them out).
 * A property's catalogue keeps the articles a stored stay SOLD on it even when it no longer offers them (rules 13, 74: sold lines are kept). The mandatory lines are
 * the server's, whatever the body says: never offered, never a typed quantity — their count follows the option's own price type.
 * Composed-stay-shared-options rules 3-8 — the articles flagged « Commune à tout le séjour » are read once for the whole stay (`utils/composedStayWide.js`): `stayWide`
 * answers `{ optionsById, timedIds, group }`, the stay-wide catalogue the extras step prices a stay line from and the group the fiche renders.
 * → null for any other stay.
 */
function composedStayOptions(db, composedStay, optionsById, selectedOptions, {
  bookingId = null, keepSold = false, leadId = null, babyBeds = 0, platform = null, quoteKind = 'reservation',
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
    // Each property's own capacity: a line sold there is bounded by it (a bathrobe count), never by the lead's.
    const capacity = Number(entry.maxGuests) > 0 ? Number(entry.maxGuests) : Number((db.prepare('SELECT maxGuests FROM read_properties WHERE id = ?').get(pid) || {}).maxGuests) || 0;
    return { ...entry, maxGuests: capacity, billableBabyBeds: resolveBillableBabyBeds({ database: db, bookingId, option: cotOption, babyBeds: entry.cotsTyped ? entry.babyBeds : babyBeds, platform }) };
  });
  const stayWide = stayWideOf(db, composedStay, optionProperties, optionsByProperty, { bookingId, keepSold });
  const mandatory = (composedStay.mandatoryOptionIds || []).map(Number);
  const stayOptions = mandatory.length
    ? db.prepare(`SELECT * FROM read_options WHERE id IN (${mandatory.map(() => '?').join(',')})`).all(...mandatory).map((option) => ({ ...option, price: Number(option.price) || 0, freeUnits: 0, propertyIds: [] }))
    : [];
  const perProperty = composedStay.mandatoryPerProperty
    ? mandatoryPropertyLines(db, optionProperties, optionsByProperty, { bookingId, keepSold: keepSold && quoteKind === 'reservation', leadId })
    : [];
  const sameLine = (line, forcedLine) => Number(line.optionId) === forcedLine.optionId
    && Number(line.propertyId ?? leadId) === forcedLine.propertyId && !line.stayWide;
  // Rule « Ménage et Linge de lit obligatoires » — the server forces each property's own cleaning and bed-linen line: added when the body omits it, quantity and
  // « offered » never the body's (a « Comprise » of the property stays offered, nothing else is).
  const forcedOf = (line) => {
    const { cardNights: _n, cardPersons: _c, cardOccurrences: _o, ...kept } = line;
    return perProperty.find((f) => sameLine(line, f)) ? { ...kept, ...perProperty.find((f) => sameLine(line, f)), quantity: 1, mandatory: true } : line;
  };
  const submitted = (Array.isArray(selectedOptions) ? selectedOptions : []).map(forcedOf);
  // A property that already carries a line of the same family (another cleaning article, a retired one it was sold) gets no second one.
  const familyOf = (propertyId, optionId) => {
    const option = (optionsByProperty.get(Number(propertyId)) || new Map()).get(Number(optionId));
    if (!option) return null;
    if (isCleaningOption(option)) return 'cleaning';
    return isBedLinenOption(option) ? 'linen' : null;
  };
  const carriesFamily = (f) => submitted.some((line) => !line.stayWide && Number(line.propertyId ?? leadId) === f.propertyId
    && familyOf(f.propertyId, line.optionId) === familyOf(f.propertyId, f.optionId));
  const missingForced = perProperty.filter((f) => !submitted.some((line) => sameLine(line, f)) && !carriesFamily(f)).map((f) => ({ ...f, quantity: 1, mandatory: true }));
  const asked = [...submitted, ...missingForced];
  const present = new Set(asked.filter((line) => line.propertyId == null).map((line) => Number(line.optionId)));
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
    stayWide,
    selectedOptions: [...asked.map((line) => (mandatory.includes(Number(line.optionId)) ? forced(line) : line)), ...added],
  };
}

// The cleaning and the bed linen of each included property, when its catalogue offers them: never an archived article (a property still linked to a retired
// « Ménage » sells its live one), the property's default one first. A stored reservation keeps only the lines it already holds (never added to it, as the
// forfait): the rest of the stay is untouched. A devis is re-quoted, so a property whose cleaning it lacks gets it (rule 20, amended 2026-12-07).
function mandatoryPropertyLines(db, optionProperties, optionsByProperty, { bookingId, keepSold, leadId }) {
  const stored = keepSold && Number(bookingId) > 0;
  return optionProperties.flatMap((entry) => {
    const pid = Number(entry.propertyId);
    const defaults = new Set((entry.defaultOptionIds || []).map(Number));
    const live = Array.from((optionsByProperty.get(pid) || new Map()).values()).filter((o) => !o.archivedAt);
    const pick = (test) => live.find((o) => test(o) && defaults.has(Number(o.id))) || live.find(test);
    const picked = [pick(isCleaningOption), pick(isBedLinenOption)].filter(Boolean);
    const held = stored ? new Set(soldOptionIdsOn(db, Number(bookingId), pid, Number(leadId) === pid)) : null;
    return picked.filter((o) => !held || held.has(Number(o.id))).map((o) => ({
      optionId: Number(o.id),
      propertyId: pid,
      offered: (entry.defaultOfferedOptionIds || []).map(Number).includes(Number(o.id)),
    }));
  });
}

// The stay-wide catalogue of the stay (rules 3-8) and the group the fiche reads: the options as the fiche renders them (the first offering property's row, at the stay's
// price and free units), their category sections and the articles an included property's defaults pre-select.
function stayWideOf(db, composedStay, optionProperties, optionsByProperty, { bookingId, keepSold }) {
  const nights = Array.isArray(composedStay.nightly) ? composedStay.nightly.length : 0;
  const soldIds = new Set();
  if (keepSold && Number(bookingId) > 0) {
    try {
      db.prepare('SELECT DISTINCT optionId FROM reservation_options WHERE reservationId = ? AND stayWide = 1').all(Number(bookingId))
        .forEach((row) => soldIds.add(Number(row.optionId)));
    } catch { /* a schema that predates the column sold nothing stay-wide */ }
  }
  const built = buildStayWide({
    properties: optionProperties.map((entry) => ({
      propertyId: Number(entry.propertyId),
      persons: entry.persons,
      freeUnits: entry.freeUnits,
      catalogue: optionsByProperty.get(Number(entry.propertyId)) || new Map(),
      defaultOptionIds: new Set((entry.defaultOptionIds || []).map(Number)),
      defaultOfferedOptionIds: new Set((entry.defaultOfferedOptionIds || []).map(Number)),
    })),
    nights,
    soldIds,
  });
  // The row as the fiche renders a catalogue option: the stored JSON columns read back, the stay's price and free units on top.
  const asJson = (value) => {
    if (typeof value !== 'string') return Array.isArray(value) ? value : [];
    try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  };
  const shown = new Map();
  [...built.options.values(), ...built.timedOptions.values()].forEach((option) => {
    shown.set(Number(option.id), {
      ...option,
      planningCardTimes: asJson(option.planningCardTimes),
      optionProgressiveTiers: asJson(option.optionProgressiveTiers),
      freeUnits: option.freeUnits || 0,
      stayWide: 1,
      // Bought for the whole stay, outside any property: nothing is pinned there (specs/options/option-pin-per-property.md rule 5).
      alwaysVisible: 0,
    });
  });
  const visible = [...shown.values()].filter(isClientVisibleOption);
  return {
    optionsById: built.options,
    timedOptions: built.timedOptions,
    timedIds: new Set(built.timedOptions.keys()),
    timedProperties: timedPropertiesOf(db, composedStay, optionProperties, optionsByProperty),
    group: {
      options: visible,
      optionGroups: groupOptionsByCategory(visible),
      defaultOptionIds: [...built.defaultOptionIds],
      includedOptionIds: [...built.includedOptionIds],
      persons: optionProperties.reduce((sum, entry) => sum + Math.max(0, Number(entry.persons) || 0), 0),
    },
  };
}

// Composed-stay-solo-parity rule 10 — what each included property needs to bill its own early arrival and late departure as on its own fiche: its own article of each
// timed type, its own nights, its own tariff rules (the night after the stay) and its own default times. → `Map<type, [{ propertyId, propertyName, option, nightlyBreakdown, rules, defaultCheckIn, defaultCheckOut }]>`.
function timedPropertiesOf(db, composedStay, optionProperties, optionsByProperty) {
  const partOf = new Map((composedStay.parts || []).map((part) => [Number(part.propertyId), part]));
  const provider = settingsProvider.create(db);
  const byType = new Map(TIMED_TYPES.map((type) => [type, []]));
  optionProperties.forEach((entry) => {
    const propertyId = Number(entry.propertyId);
    const part = partOf.get(propertyId);
    if (!part || !Array.isArray(part.nights)) return;
    const catalogue = Array.from((optionsByProperty.get(propertyId) || new Map()).values());
    const row = db.prepare('SELECT name FROM read_properties WHERE id = ?').get(propertyId);
    let scope = null;
    TIMED_TYPES.forEach((type) => {
      const option = catalogue.find((o) => o.autoOptionType === type && Number(o.autoEnabled || 0) === 1 && !o.archivedAt && isStayWideEligible(o));
      if (!option) return;
      if (!scope) {
        const clock = provider.for('stayClock', { propertyId, platform: 'direct' });
        scope = {
          rules: provider.for('nights', { propertyId, platform: 'direct' }).tariff.rules,
          defaultCheckIn: clock.defaultCheckIn || '15:00',
          defaultCheckOut: clock.defaultCheckOut || '10:00',
        };
      }
      byType.get(type).push({
        propertyId,
        propertyName: row ? row.name : '',
        option,
        nightlyBreakdown: part.nights.map((n) => ({ date: n.date, price: Number(n.price || 0) })),
        ...scope,
      });
    });
  });
  return byType;
}

// The articles a stored stay sold on one property (a line naming none belongs to the fiche's own property: the lead).
function soldOptionIdsOn(db, reservationId, propertyId, isLead) {
  try {
    return db.prepare('SELECT DISTINCT optionId FROM reservation_options WHERE reservationId = ? AND (propertyId = ? OR (? = 1 AND propertyId IS NULL))')
      .all(reservationId, propertyId, isLead ? 1 : 0).map((row) => Number(row.optionId));
  } catch { return []; }
}

function storedTaxModeOf(db, bookingId, platformKey) {
  if (!(Number(bookingId) > 0)) return null;
  try {
    const row = db.prepare('SELECT platform, touristTaxModeSnapshot AS snapshot FROM reservations WHERE id = ?').get(Number(bookingId));
    return row && row.snapshot && String(row.platform || 'direct').toLowerCase() === platformKey ? row.snapshot : null;
  } catch { return null; }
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
  // The display rank is no pricing fact: the quote echoes the logement without it (specs/settings/property-display-order.md).
  const { sortOrder: displayRank, ...property } = db.prepare('SELECT * FROM read_properties WHERE id = ?').get(propertyId) || {};
  if (!property.id) {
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
  // D-L2-9 — a stored stay keeps the tourist-tax mode its tax was collected under, while its platform is still the one it was sold on.
  const scope = { propertyId, platform: normalizedPlatform, touristTaxModeSnapshot: storedTaxModeOf(db, bookingId, normalizedPlatform) };
  const settings = Object.fromEntries(
    ['nights', 'extraGuests', 'touristTax', 'stayClock', 'schedule', 'vat', 'articles'].map((component) => [component, provider.for(component, scope)]),
  );
  const rules = settings.nights.tariff.rules;
  // specs/sas/sas-cleaning-platform-price.md rule 1 — the stay's cleaning is priced at its platform's cleaning fee when that platform bills one.
  const platformCleaning = platformCleaningPriceOf(db, propertyId, platform);
  const optionsById = new Map(getApplicableOptions(db, propertyId).map((option) => [Number(option.id),
    platformCleaning !== null && option.autoOptionType === 'cleaning' ? { ...option, price: platformCleaning } : option]));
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
        db.prepare('SELECT optionId FROM read_property_option_defaults WHERE propertyId = ? AND offered = 1')
          .all(propertyId)
          .map((r) => Number(r.optionId)),
      );
    } catch { return new Set(); }
  })();
  // specs/options/baby-bed-supplement.md §3.3 — resolved ONCE, from the database: a booking already stored
  // with cots and no supplement line was sold before the supplement existed and bills 0 cot forever.
  const babyBedOption = findBabyBedOption(Array.from(optionsById.values()));
  const billableBabyBeds = resolveBillableBabyBeds({
    database: db, bookingId, option: babyBedOption, babyBeds, platform,
  });

  // specs/reservations/domain-privatization.md — a plugin composes a stay that spans several properties (null for every other stay); its schedule
  // settings replace the lead property's (rule 20).
  const composedStay = composeStay(db, input);
  // Grouped-platform-listings rule 18 — a composed stay on a platform takes the platform's deposit and payout rules, not the plugin's own schedule.
  if (composedStay && composedStay.schedule && !saleChannel(platform).platformSale) settings.schedule = { ...settings.schedule, ...composedStay.schedule };
  if (composedStay && composedStay.stayClock) settings.stayClock = { ...settings.stayClock, ...composedStay.stayClock };
  // specs/reservations/multi-property-stays.md rules 13, 15-17 — a composed stay sells its options property by property: each property's own catalogue, its own
  // defaults, and the stay-level articles (the mandatory « Forfait privatisation ») that no property offers.
  const composedOptions = composedStayOptions(db, composedStay, optionsById, input.selectedOptions, {
    bookingId, keepSold: Boolean(storedLodging), leadId: propertyId, babyBeds, platform, quoteKind,
  });
  if (composedOptions) composedOptions.stayOptions.forEach((option) => optionsById.set(Number(option.id), option));
  // Rule 3 — « Arrivée anticipée » / « Départ tardif » are the stay's: the common option, at the highest price, is what the engine derives the line from.
  if (composedOptions) composedOptions.stayWide.timedOptions.forEach((option, optionId) => optionsById.set(Number(optionId), option));

  // specs/linen/bathrobe-stay-option.md rule 7bis — only a catalogue that holds the bathrobe reads the sessions' counts.
  const equipmentSessions = Array.from(optionsById.values()).some((option) => Number(option.countsAsBathrobe || 0) === 1)
    ? sessionEquipment.sessionUnitsOf(db, Number(bookingId) > 0 ? Number(bookingId) : null, input.selectedResources)
    : null;
  // specs/guest-app/guest-app-arrival-time.md rule 16 — every quote of a stored stay (save, preview, replay, readers) reads the hour an early surcharge
  // was paid or became due for; a caller that names none (or `null`: nothing due) is believed.
  let earlyArrivalDueTime = input.earlyArrivalDueTime;
  if (earlyArrivalDueTime === undefined) {
    earlyArrivalDueTime = null;
    if (Number(bookingId) > 0) {
      try {
        earlyArrivalDueTime = (db.prepare('SELECT earlyArrivalDueTime FROM reservations WHERE id = ?').get(Number(bookingId)) || {}).earlyArrivalDueTime || null;
      } catch { earlyArrivalDueTime = null; }
    }
  }

  // The late departure's own due hour, read the same way (specs/guest-app/guest-app-early-late-booking.md rule 16).
  let lateDepartureDueTime = input.lateDepartureDueTime;
  if (lateDepartureDueTime === undefined) {
    lateDepartureDueTime = null;
    if (Number(bookingId) > 0) {
      try {
        lateDepartureDueTime = (db.prepare('SELECT lateDepartureDueTime FROM reservations WHERE id = ?').get(Number(bookingId)) || {}).lateDepartureDueTime || null;
      } catch { lateDepartureDueTime = null; }
    }
  }

  return {
    ...input,
    equipmentSessions,
    earlyArrivalDueTime,
    lateDepartureDueTime,
    ...(composedOptions ? {
      selectedOptions: composedOptions.selectedOptions,
      optionsByProperty: composedOptions.optionsByProperty,
      defaultOfferedByProperty: composedOptions.defaultOfferedByProperty,
      stayWide: composedOptions.stayWide,
    } : {}),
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
