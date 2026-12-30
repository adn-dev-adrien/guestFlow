// Options model — option catalog CRUD + the property_options applicability links + progressive-tier
// normalization. SQL moved verbatim from routes/options.js.

const db = require('../../../database');
const { sentenceCase, capitalizeFirst } = require('../../../shared/textFormatters');
const { formatTimeShort } = require('../../../shared/dateFr');
const { normalizeCategory, pinCancellationInsurance } = require('../utils/optionGrouping');
const { insuranceOffered, insuranceCaption } = require('../utils/quotePostProcessors');
const { archiveBlockedReason } = require('../utils/optionArchiveGuard');
const { scopePayload, withStoredScope } = require('../utils/optionPayloadScope');
const { CELLS, parseMomentPrices } = require('../utils/optionMoment');

// specs/plugins/plugins-phase-3b-neat.md rule 21 — the catalogue hides the cancellation insurance while no plugin
// offers it. The row and its settings stay; they come back with the plugin.
const hiddenInsurance = (o) => Number(o && o.isCancellationInsurance ? 1 : 0) === 1 && !insuranceOffered();
// The fiche's tile caption of a plugin-priced insurance (specs/payments/cancellation-insurance.md §6.2).
const withInsuranceCaption = (o) => {
  const caption = Number(o.isCancellationInsurance || 0) === 1 ? insuranceCaption() : null;
  return caption ? { ...o, priceCaption: caption } : o;
};

function normalizeProgressiveOptionTiers(raw) {
  let parsed = [];
  if (Array.isArray(raw)) parsed = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const json = JSON.parse(raw);
      parsed = Array.isArray(json) ? json : [];
    } catch {
      parsed = [];
    }
  }

  const byParticipant = new Map();
  for (const line of parsed) {
    const participantNumber = Math.max(1, Math.floor(Number(line?.participantNumber || 0)));
    const unitPrice = Math.max(0, Number(line?.unitPrice || 0));
    if (!Number.isFinite(participantNumber) || !Number.isFinite(unitPrice)) continue;
    byParticipant.set(participantNumber, { participantNumber, unitPrice });
  }

  return Array.from(byParticipant.values())
    .sort((a, b) => a.participantNumber - b.participantNumber)
    .map((line) => ({ participantNumber: Number(line.participantNumber), unitPrice: Number(line.unitPrice) }));
}

function createOptionsModel(database) {
  // Breakfast default time (specs/options/breakfast-time.md). Persisted via a dedicated write so the big INSERT/UPDATE stays untouched.
  function persistBreakfastTime(optionId, payload) {
    if (payload.breakfastTime === undefined) return;
    const t = formatTimeShort(payload.breakfastTime) || '09:00';
    database.prepare('UPDATE options SET breakfastTime = ? WHERE id = ?').run(t, optionId);
  }
  // Breakfast push notice in minutes (specs/sas/sas-breakfast-bread-and-push.md rule 7). Clamped to [0, 240], default 30 on invalid input.
  function persistBreakfastNotifyLeadMinutes(optionId, payload) {
    if (payload.breakfastNotifyLeadMinutes === undefined) return;
    const n = Number(payload.breakfastNotifyLeadMinutes);
    const lead = Number.isFinite(n) ? Math.min(240, Math.max(0, Math.round(n))) : 30;
    database.prepare('UPDATE options SET breakfastNotifyLeadMinutes = ? WHERE id = ?').run(lead, optionId);
  }
  // specs/options/option-purchase-reminder.md rule 1. `undefined` leaves it as-is.
  function persistPurchaseReminder(optionId, payload) {
    if (payload.purchaseReminder === undefined) return;
    database.prepare('UPDATE options SET purchaseReminder = ? WHERE id = ?').run(payload.purchaseReminder ? 1 : 0, optionId);
  }
  // Client-visibility flag (specs/linen/laundry-bath-mat.md §3 rule 11). Generic per-option switch,
  // persisted via a dedicated write so the big INSERT/UPDATE stays
  // untouched. `undefined` payload → leave as-is (back-compat); the column defaults to 1 = visible.
  function persistDisplayToClient(optionId, payload) {
    if (payload.displayToClient === undefined) return;
    database.prepare('UPDATE options SET displayToClient = ? WHERE id = ?').run(payload.displayToClient ? 1 : 0, optionId);
  }
  // Grouping label (specs/options/option-categories.md §3 rules 1, 6).
  // `undefined` payload → leave as-is, so a caller that doesn't know about categories (the SAS
  // upsell path, an older client) can't silently un-group an option.
  function persistCategory(optionId, payload) {
    if (payload.category === undefined) return;
    database.prepare('UPDATE options SET category = ? WHERE id = ?')
      .run(normalizeCategory(payload.category), optionId);
  }
  // Pin outside the category collapse, per property (specs/options/option-pin-per-property.md rules 1-2): the flag lives on the link, so only
  // the properties the option is proposed on can carry it. `undefined` leaves it as-is so a caller unaware of the field can't silently unpin.
  function persistPinnedProperties(optionId, payload) {
    if (payload.pinnedPropertyIds === undefined) return;
    const pinned = (payload.pinnedPropertyIds || []).map(Number);
    database.prepare('UPDATE property_options SET alwaysVisible = 0 WHERE optionId = ?').run(optionId);
    const pin = database.prepare('UPDATE property_options SET alwaysVisible = 1 WHERE optionId = ? AND propertyId = ?');
    for (const propertyId of pinned) pin.run(optionId, propertyId);
  }
  // { pinnedPropertyIds } for the admin payload; the raw `options.alwaysVisible` column is no longer read.
  const withPinned = (option) => {
    const { alwaysVisible, ...rest } = option;
    return { ...rest, pinnedPropertyIds: pinnedPropertyIdsFor(rest.id) };
  };
  // « Commune à tout le séjour » (specs/reservations/composed-stay-shared-options.md rule 1). `undefined` leaves it as-is.
  function persistStayWide(optionId, payload) {
    if (payload.stayWide === undefined) return;
    database.prepare('UPDATE options SET stayWide = ? WHERE id = ?').run(payload.stayWide ? 1 : 0, optionId);
  }
  // THE cancellation insurance (specs/payments/cancellation-insurance.md §3.2 rules 11-12). `undefined` leaves it as-is so a caller unaware of the flag can't silently clear it.
  // Setting it clears every other row: the flag is exclusive, and the public API resolves it by
  // reading « the flagged option », not « a flagged option ».
  function persistCancellationInsurance(optionId, payload) {
    if (payload.isCancellationInsurance === undefined) return;
    if (payload.isCancellationInsurance) {
      database.prepare('UPDATE options SET isCancellationInsurance = 0 WHERE id != ?').run(optionId);
      database.prepare('UPDATE options SET isCancellationInsurance = 1 WHERE id = ?').run(optionId);
    } else {
      database.prepare('UPDATE options SET isCancellationInsurance = 0 WHERE id = ?').run(optionId);
    }
  }
  // THE bathrobe (specs/linen/bathrobe-stay-option.md rule 1): `autoOptionType = 'bathrobe'` follows the switch.
  // Exclusivity is refused by the controller before any write; this only keeps the two columns in step.
  function persistBathrobe(optionId, payload) {
    if (payload.countsAsBathrobe !== undefined) {
      database.prepare('UPDATE options SET countsAsBathrobe = ? WHERE id = ?').run(payload.countsAsBathrobe ? 1 : 0, optionId);
    }
    database.prepare("UPDATE options SET autoOptionType = 'bathrobe' WHERE id = ? AND countsAsBathrobe = 1").run(optionId);
    database.prepare("UPDATE options SET autoOptionType = NULL WHERE id = ? AND countsAsBathrobe = 0 AND autoOptionType = 'bathrobe'").run(optionId);
  }
  // The other article that already is the bathrobe, or null (the refusal of a second one).
  function bathrobeHolder(exceptId = null) {
    return database.prepare('SELECT id, title FROM options WHERE countsAsBathrobe = 1 AND id != ? ORDER BY id LIMIT 1').get(exceptId == null ? -1 : Number(exceptId)) || null;
  }
  // Prices by moment (specs/options/option-day-evening-prices.md §5): the switch, the four prices and the clock's resource. The plain `price`
  // follows the Journée · Semaine cell while the switch is on, so every reader of the plain price reads the rule-7 fallback. The four prices
  // and the per-property rows stay stored when the switch goes off. `undefined` leaves the columns as they are.
  const hourlyResourceIds = () => {
    try { return database.prepare("SELECT id FROM resources WHERE priceType = 'per_hour' ORDER BY id").all().map((r) => Number(r.id)); }
    catch { return []; }
  };
  function persistMomentPricing(optionId, payload) {
    if (payload.momentPrices !== undefined && payload.momentPrices !== null) {
      const prices = Object.fromEntries(CELLS.map((cell) => [cell, Number(String(payload.momentPrices[cell]).replace(',', '.'))]));
      if (CELLS.every((cell) => Number.isFinite(prices[cell]))) {
        database.prepare('UPDATE options SET momentPrices = ? WHERE id = ?').run(JSON.stringify(prices), optionId);
      }
    }
    if (payload.momentClockResourceId !== undefined) {
      const clock = payload.momentClockResourceId === null || payload.momentClockResourceId === '' ? null : Number(payload.momentClockResourceId);
      database.prepare('UPDATE options SET momentClockResourceId = ? WHERE id = ?').run(clock, optionId);
    }
    if (payload.momentPricing !== undefined) {
      database.prepare('UPDATE options SET momentPricing = ? WHERE id = ?').run(payload.momentPricing ? 1 : 0, optionId);
    }
    const row = database.prepare('SELECT momentPricing, momentPrices FROM options WHERE id = ?').get(optionId);
    const prices = row && Number(row.momentPricing) === 1 ? parseMomentPrices(row.momentPrices) : null;
    if (prices) database.prepare('UPDATE options SET price = ? WHERE id = ?').run(prices.weekDay, optionId);
  }
  // The API shape of the three columns: a boolean, the four prices as an object (null before the first grid).
  function decorateMoment(option) {
    if (!option) return option;
    option.momentPricing = Number(option.momentPricing || 0) === 1;
    option.momentPrices = parseMomentPrices(option.momentPrices);
    option.momentClockResourceId = option.momentClockResourceId == null ? null : Number(option.momentClockResourceId);
    return option;
  }
  // Option-driven planning cards (specs/options/option-planning-card.md §3.1). Persisted via a dedicated
  // write so the big INSERT/UPDATE stays untouched.
  function persistPlanningCard(optionId, payload) {
    if (payload.showsPlanningCard === undefined) return;
    const shows = payload.showsPlanningCard ? 1 : 0;
    // Two day-based modes (specs/options/option-planning-card.md §3.1): « une fois par jour » (one slot) or
    // « plusieurs fois par jour » (N slots). Legacy 'daily' maps to multiple. No fixed-date mode.
    const repeat = (payload.cardRepeat === 'multiple_per_day' || payload.cardRepeat === 'daily')
      ? 'multiple_per_day'
      : 'once_per_day';
    // Normalize the slots: an array of valid HH:MM strings; « une fois par jour » keeps exactly one.
    const rawTimes = Array.isArray(payload.planningCardTimes) ? payload.planningCardTimes : [];
    let times = rawTimes.map((t) => formatTimeShort(t)).filter(Boolean);
    if (repeat === 'once_per_day') times = times.slice(0, 1);
    if (shows && times.length === 0) times = ['09:00']; // a shown card always has ≥1 slot
    database.prepare(
      'UPDATE options SET showsPlanningCard = ?, cardRepeat = ?, planningCardDate = ?, planningCardTimes = ? WHERE id = ?'
    ).run(shows, repeat, null, JSON.stringify(times), optionId);
  }
  // Parse the stored planningCardTimes JSON into a clean HH:MM array for API consumers.
  /**
   * The English title no longer lives on the row (specs/site/translation-catalogue.md §5): it comes from
   * the catalogue, and is attached here so every consumer downstream — the pricing engine, the public
   * projections, the devis PDF — keeps reading `titleEn` exactly as it always has, `null` when there
   * is no translation.
   *
   * The map is built once per listing and passed down: a lookup per row would be a query per row.
   */
  function englishTitles() {
    try { return require('../ports/emails').englishValues(database); }
    catch { return new Map(); }
  }

  function attachEnglish(option, english) {
    if (!option) return option;
    const { optionKey } = require('../ports/emails');
    option.titleEn = english.get(optionKey(option.id, 'title')) || option.titleEn || null;
    return option;
  }

  function decoratePlanningCard(option) {
    decorateMoment(option);
    if (!option) return option;
    let times = [];
    try { const parsed = JSON.parse(option.planningCardTimes || '[]'); if (Array.isArray(parsed)) times = parsed; }
    catch { times = []; }
    option.planningCardTimes = times;
    return option;
  }

  const propertyIdsFor = (optionId) => database
    .prepare('SELECT propertyId FROM property_options WHERE optionId = ? ORDER BY propertyId')
    .all(optionId)
    .map((r) => r.propertyId);

  const pinnedPropertyIdsFor = (optionId) => database
    .prepare('SELECT propertyId FROM property_options WHERE optionId = ? AND alwaysVisible = 1 ORDER BY propertyId')
    .all(optionId)
    .map((r) => r.propertyId);

  // Per-property price overrides (specs/options/per-property-option-prices.md). Returns { [propertyId]: price }
  // for the rows that exist; an absent property inherits the option's base price.
  const propertyPricesFor = (optionId) => {
    return database
      .prepare('SELECT propertyId, price FROM property_option_prices WHERE optionId = ? ORDER BY propertyId')
      .all(optionId)
      .reduce((acc, row) => { acc[String(row.propertyId)] = Number(row.price || 0); return acc; }, {});
  };
  // Per-property « inclus par défaut » (specs/options/per-property-default-options.md). Returns
  // { [propertyId]: { offered: bool } } for the properties where this option is a default.
  const propertyDefaultsFor = (optionId) => {
    return database
      .prepare('SELECT propertyId, offered FROM property_option_defaults WHERE optionId = ? ORDER BY propertyId')
      .all(optionId)
      .reduce((acc, r) => { acc[String(r.propertyId)] = { offered: Number(r.offered) === 1 }; return acc; }, {});
  };
  // Replace the option's default rows from `payload.propertyDefaults` = { [propertyId]: { default, offered } }.
  // `undefined` payload → leave untouched. Auto-timed options (autoEnabled) are engine-derived and can
  // never be defaults → their default rows are cleared. Setting a default implies applicability.
  function persistPropertyDefaults(optionId, payload) {
    if (payload.propertyDefaults === undefined) return;
    database.prepare('DELETE FROM property_option_defaults WHERE optionId = ?').run(optionId);
    if (payload.autoEnabled) return; // auto-timed → never a default
    const ensureApplicable = database.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)');
    const insert = database.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, ?)');
    for (const [pid, cfg] of Object.entries(payload.propertyDefaults || {})) {
      const propertyId = Number(pid);
      if (!Number.isInteger(propertyId) || propertyId <= 0) continue;
      if (!cfg || !cfg.default) continue; // only persist properties marked « inclus par défaut »
      ensureApplicable.run(propertyId, optionId);
      insert.run(propertyId, optionId, cfg.offered ? 1 : 0);
    }
  }

  // Per-property bath-mat quantity (specs/linen/laundry-bath-mat.md §4). Returns { [propertyId]: qty }
  // for the rows that exist; an absent property means 0. Strict mirror of propertyPricesFor.
  const propertyBathMatsFor = (optionId) => {
    return database
      .prepare('SELECT propertyId, quantity FROM property_option_bath_mats WHERE optionId = ? ORDER BY propertyId')
      .all(optionId)
      .reduce((acc, row) => { acc[String(row.propertyId)] = Number(row.quantity || 0); return acc; }, {});
  };
  // Replace the per-property bath-mat quantity rows. A blank/empty value or 0 means "no bath mat
  // for that property" (no row). `undefined` payload → leave untouched. Mirror of persistPropertyPrices.
  function persistPropertyBathMats(optionId, payload) {
    if (payload.propertyBathMats === undefined) return;
    database.prepare('DELETE FROM property_option_bath_mats WHERE optionId = ?').run(optionId);
    const insert = database.prepare('INSERT INTO property_option_bath_mats (propertyId, optionId, quantity) VALUES (?, ?, ?)');
    for (const [pid, raw] of Object.entries(payload.propertyBathMats || {})) {
      if (raw === null || raw === undefined || raw === '') continue;
      const quantity = Math.floor(Number(raw));
      const propertyId = Number(pid);
      if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(propertyId) || propertyId <= 0) continue;
      insert.run(propertyId, optionId, quantity);
    }
  }

  // The free units a recipe wrote on each property's row (specs/pricing/tariff-recipes.md rules 51, 69): { [propertyId]: n } for
  // the rows that hold some. The editor never sends them.
  const freeUnitsFor = (optionId) => {
    return Object.fromEntries(database
      .prepare('SELECT propertyId, freeUnits FROM property_option_prices WHERE optionId = ? AND freeUnits > 0')
      .all(optionId)
      .map((row) => [String(row.propertyId), Number(row.freeUnits)]));
  };
  // Replace the override rows for an option. A blank/empty value means "inherit the base price" (no
  // row); an explicit number (incl. 0 = free) is persisted, with the free units its row already held.
  // `undefined` payload → leave untouched.
  function persistPropertyPrices(optionId, payload) {
    if (payload.propertyPrices === undefined) return;
    const freeUnits = freeUnitsFor(optionId);
    database.prepare('DELETE FROM property_option_prices WHERE optionId = ?').run(optionId);
    const insert = database.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (?, ?, ?, ?)');
    for (const [pid, raw] of Object.entries(payload.propertyPrices || {})) {
      if (raw === null || raw === undefined || raw === '') continue; // blank = inherit
      const price = Number(raw);
      const propertyId = Number(pid);
      if (!Number.isFinite(price) || price < 0 || !Number.isInteger(propertyId) || propertyId <= 0) {
        throw new Error(`Invalid per-property price for property ${pid}: ${JSON.stringify(raw)}`);
      }
      insert.run(propertyId, optionId, price, freeUnits[String(propertyId)] || 0);
    }
  }

  const model = {

    list() {
      // Ungrouped options ('') come first, then the categories alphabetically — the same reading
      // order the fiche and the public widget render (specs/options/option-categories.md §3 rule 3).
      const order = 'ORDER BY category, title';
      const rows = database.prepare(`SELECT * FROM options WHERE archivedAt IS NULL ${order}`).all();
      const english = englishTitles();
      // Same reading order as the fiche: the cancellation insurance sits just after « Départ
      // tardif » instead of under « A » (specs/payments/cancellation-insurance.md §3.2 rule 17bis).
      return pinCancellationInsurance(rows.filter((o) => !hiddenInsurance(o))).map((o) => attachEnglish(decoratePlanningCard({
        ...withPinned(o),
        propertyIds: propertyIdsFor(o.id),
        propertyPrices: propertyPricesFor(o.id),
        propertyDefaults: propertyDefaultsFor(o.id),
        propertyBathMats: propertyBathMatsFor(o.id),
        optionProgressiveTiers: normalizeProgressiveOptionTiers(o.optionProgressiveTiers),
      }), english));
    },

    get(id) {
      const option = database.prepare('SELECT * FROM options WHERE id = ?').get(id);
      if (!option || hiddenInsurance(option)) return null;
      delete option.alwaysVisible;
      option.pinnedPropertyIds = pinnedPropertyIdsFor(id);
      option.propertyIds = propertyIdsFor(id);
      option.propertyPrices = propertyPricesFor(id);
      option.propertyDefaults = propertyDefaultsFor(id);
      option.propertyBathMats = propertyBathMatsFor(id);
      option.propertyFreeUnits = freeUnitsFor(id);
      option.optionProgressiveTiers = normalizeProgressiveOptionTiers(option.optionProgressiveTiers);
      return attachEnglish(decoratePlanningCard(option), englishTitles());
    },

    // Options applicable to a single property (via the property_options link). Used by the public
    // API to expose only the options a visitor can pick for that property (specs/site/public-api.md).
    listForProperty(propertyId) {
      // Applicable options = those EXPLICITLY linked to this property (specs/options/option-property-scope.md
      // §3.3). The legacy « linked to no property = global » clause is removed: an option with no link is
      // available nowhere. Mirrors the pricing engine (getApplicableOptions: `propertyIds.includes(pid)`).
      // `price` is the EFFECTIVE price for this property: the per-property override
      // (property_option_prices) when present, else the option's base price
      // (specs/options/per-property-option-prices.md).
      const pid = Number(propertyId);
      const rows = database.prepare(`
        SELECT o.*, pop.price AS __propertyPrice, po.alwaysVisible AS __pinned
        FROM options o
        JOIN property_options po ON po.optionId = o.id AND po.propertyId = ?
        LEFT JOIN property_option_prices pop ON pop.optionId = o.id AND pop.propertyId = ?
        WHERE o.archivedAt IS NULL
        ORDER BY o.category, o.title
      `).all(pid, pid);
      const english = englishTitles();
      return rows.filter((o) => !hiddenInsurance(o)).map((o) => {
        const { __propertyPrice, __pinned, ...rest } = o;
        return withInsuranceCaption(attachEnglish(decoratePlanningCard({
          ...rest,
          // Rule 1 — pinned on THIS property (the link's flag), not on the option.
          alwaysVisible: Number(__pinned) === 1 ? 1 : 0,
          // Rule 4: with the switch on, the four prices apply on every property — a stored per-property price is kept, unused.
          price: __propertyPrice != null && Number(rest.momentPricing || 0) !== 1 ? Number(__propertyPrice) : Number(rest.price || 0),
          optionProgressiveTiers: normalizeProgressiveOptionTiers(rest.optionProgressiveTiers),
        }), english));
      });
    },

    /**
     * THE cancellation insurance for a property (specs/payments/cancellation-insurance.md §3.2), or null.
     *
     * Built on `listForProperty` so it inherits applicability, the archived filter AND the
     * effective per-property price (a percentage for a `percent_of_stay` insurance). Returns null
     * when no option carries the flag, when it isn't applicable to that property, or when it is
     * still unpriced — an insurance at 0 is not an offer (rule 15).
     */
    // `dynamicPrice` (specs/plugins/plugins-phase-3b-neat.md rule 2): with a plugin pricing it per stay, the
    // insurance is sellable even at a static price of 0 — the static tariff is then only the
    // fallback. Without it, unpriced = invisible (rule 15).
    getCancellationInsurance(propertyId, { dynamicPrice = false } = {}) {
      const found = this.listForProperty(propertyId)
        .filter((o) => Number(o.isCancellationInsurance || 0) === 1)
        .sort((a, b) => Number(a.id) - Number(b.id))[0] || null;
      if (!found) return null;
      if (Number(found.price || 0) <= 0 && !dynamicPrice) return null;
      return found;
    },

    bathrobeHolder,
    hourlyResourceIds,

    /** `[{ id, title }]` of the manual options whose purchase is reminded (archived ones included: what was sold must still be bought). */
    purchaseReminderOptions: () => database.prepare("SELECT id, title FROM options WHERE purchaseReminder = 1 AND COALESCE(autoOptionType, '') = ''").all(),

    create(rawPayload = {}) {
      const payload = scopePayload(rawPayload);
      const insertOption = database.prepare(`
        INSERT INTO options (
          title, description, priceType, price, optionProgressiveTiers,
          autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold,
          countsAsBedLinen, countsAsBathroomLinen,
          linenIncludesSingle, linenIncludesDouble, linenIncludesBaby,
          towelLargePerPerson, towelMediumPerPerson, towelSmallPerPerson
        )
        VALUES (?, ?, ?, ?, ?,  ?, ?, ?, ?,  ?, ?,  ?, ?, ?,  ?, ?, ?)
      `);
      const insertLink = database.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)');
      const optionId = database.transaction(() => {
        const args = [
          sentenceCase(payload.title),
          capitalizeFirst(payload.description),
          payload.priceType || 'per_stay',
          payload.priceType === 'free' ? 0 : Number(payload.price || 0),
          JSON.stringify(normalizeProgressiveOptionTiers(payload.optionProgressiveTiers)),
          payload.autoOptionType || null,
          payload.autoEnabled ? 1 : 0,
          payload.autoPricingMode || 'fixed',
          payload.autoFullNightThreshold || null,
          payload.countsAsBedLinen ? 1 : 0,
          payload.countsAsBathroomLinen ? 1 : 0,
          // Bed-linen per-type includes (specs §3.5.ter). Default ON to preserve legacy behaviour.
          payload.linenIncludesSingle === undefined ? 1 : (payload.linenIncludesSingle ? 1 : 0),
          payload.linenIncludesDouble === undefined ? 1 : (payload.linenIncludesDouble ? 1 : 0),
          payload.linenIncludesBaby   === undefined ? 1 : (payload.linenIncludesBaby   ? 1 : 0),
          // Bathroom-linen per-person multipliers. Coerce to a non-negative integer; default
          // shape (1 large + 1 small) preserves the previous "1 set per person" semantic.
          Math.max(0, Math.floor(Number(payload.towelLargePerPerson  ?? 1))),
          Math.max(0, Math.floor(Number(payload.towelMediumPerPerson ?? 0))),
          Math.max(0, Math.floor(Number(payload.towelSmallPerPerson  ?? 1))),
        ];
        const result = insertOption.run(...args);
        const id = result.lastInsertRowid;
        for (const pid of (payload.propertyIds || [])) insertLink.run(pid, id);
        persistBreakfastTime(id, payload);
        persistBreakfastNotifyLeadMinutes(id, payload);
        persistPlanningCard(id, payload);
        persistPropertyPrices(id, payload);
        persistPropertyDefaults(id, payload);
        persistPropertyBathMats(id, payload);
        persistDisplayToClient(id, payload);
        persistPurchaseReminder(id, payload);
        persistCategory(id, payload);
        persistPinnedProperties(id, payload);
        persistStayWide(id, payload);
        persistCancellationInsurance(id, payload);
        persistBathrobe(id, payload);
        persistMomentPricing(id, payload);
        return id;
      })();
      return { id: optionId };
    },

    update(id, rawPayload = {}) {
      const storedRow = database.prepare('SELECT * FROM options WHERE id = ?').get(id);
      if (!storedRow) return { ok: true };
      // specs/options/options-resources-ux.md rule 33 (audit R25-DB-1) — a key the save does not send keeps the stored value: the
      // side panel never sends the auto-option columns, and `autoEnabled = 0` took « Lit bébé » off every new stay.
      const payload = scopePayload(withStoredScope(rawPayload, { ...storedRow, propertyIds: propertyIdsFor(id) }));
      const sentKey = (key) => rawPayload[key] !== undefined;
      const bit = (key) => (payload[key] ? 1 : 0);
      const towels = (key, fallback) => Math.max(0, Math.floor(Number(payload[key] ?? fallback)));
      const writers = {
        title: () => sentenceCase(payload.title),
        description: () => capitalizeFirst(payload.description),
        priceType: () => payload.priceType || 'per_stay',
        optionProgressiveTiers: () => JSON.stringify(normalizeProgressiveOptionTiers(payload.optionProgressiveTiers)),
        autoOptionType: () => payload.autoOptionType || null,
        autoEnabled: () => bit('autoEnabled'),
        autoPricingMode: () => payload.autoPricingMode || 'fixed',
        autoFullNightThreshold: () => payload.autoFullNightThreshold || null,
        countsAsBedLinen: () => bit('countsAsBedLinen'),
        countsAsBathroomLinen: () => bit('countsAsBathroomLinen'),
        linenIncludesSingle: () => bit('linenIncludesSingle'),
        linenIncludesDouble: () => bit('linenIncludesDouble'),
        linenIncludesBaby: () => bit('linenIncludesBaby'),
        towelLargePerPerson: () => towels('towelLargePerPerson', 1),
        towelMediumPerPerson: () => towels('towelMediumPerPerson', 0),
        towelSmallPerPerson: () => towels('towelSmallPerPerson', 1),
      };
      const values = Object.fromEntries(Object.entries(writers).map(([column, write]) => [column, sentKey(column) ? write() : storedRow[column]]));
      values.price = values.priceType === 'free' ? 0 : (sentKey('price') ? Number(payload.price || 0) : storedRow.price);
      const columns = Object.keys(values);
      const updateOption = database.prepare(`UPDATE options SET ${columns.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`);
      const deleteLinks = database.prepare('DELETE FROM property_options WHERE optionId = ?');
      const insertLink = database.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)');
      // The delete-and-reinsert of the links below would drop their pin: a save that does not send it keeps what was stored.
      const keptPins = pinnedPropertyIdsFor(id);
      database.transaction(() => {
        updateOption.run({ ...values, id });
        deleteLinks.run(id);
        for (const pid of (payload.propertyIds || [])) insertLink.run(pid, id);
        persistBreakfastTime(id, payload);
        persistBreakfastNotifyLeadMinutes(id, payload);
        persistPlanningCard(id, payload);
        persistPropertyPrices(id, payload);
        persistPropertyDefaults(id, { ...payload, autoEnabled: values.autoEnabled });
        persistPropertyBathMats(id, payload);
        persistDisplayToClient(id, payload);
        persistPurchaseReminder(id, payload);
        persistCategory(id, payload);
        persistPinnedProperties(id, { pinnedPropertyIds: payload.pinnedPropertyIds ?? keptPins });
        persistStayWide(id, payload);
        persistCancellationInsurance(id, payload);
        persistBathrobe(id, payload);
        persistMomentPricing(id, payload);
      })();
      return { ok: true };
    },

    // Soft-delete (specs/options/option-soft-delete.md): archive the option instead of deleting it, so the
    // reservations that already use it keep it (the `reservation_options → options` JOIN still resolves).
    // The row + reservation_options + property_options (applicability, for re-pricing existing
    // reservations) are kept; only the per-property DEFAULT rows are removed so the option stops being
    // auto-added to new reservations. Auto-options (autoOptionType) are non-deletable (UI + here).
    remove(id) {
      const row = database.prepare('SELECT autoOptionType, isCancellationInsurance FROM options WHERE id = ?').get(id);
      if (!row) return { error: 'OPTION_NOT_FOUND', status: 404 };
      // specs/payments/cancellation-insurance.md rule 14 — the insurance is not deletable, like the typed seeds.
      if (archiveBlockedReason(row)) return { error: 'AUTO_OPTION_NON_DELETABLE', status: 409 };
      database.transaction(() => {
        database.prepare("UPDATE options SET archivedAt = datetime('now') WHERE id = ?").run(id);
        // Stop auto-adding to NEW reservations (keep property_options applicability for re-pricing).
        database.prepare('DELETE FROM property_option_defaults WHERE optionId = ?').run(id);
      })();
      return { ok: true, archived: true };
    },

    // specs/options/options-resources-ux.md rule 26 — the archived options, the latest archived first.
    listArchived() {
      return database.prepare('SELECT * FROM options WHERE archivedAt IS NOT NULL ORDER BY archivedAt DESC, id DESC').all()
        .map((o) => ({ ...o, propertyIds: propertyIdsFor(o.id) }));
    },

    // Rule 27 — an archived option comes back to the catalogue. The per-property defaults the archive
    // dropped are not restored (specs/options/option-soft-delete.md rule 5): the operator decides again.
    restore(id) {
      const row = database.prepare('SELECT archivedAt FROM options WHERE id = ?').get(id);
      if (!row) return { error: 'OPTION_NOT_FOUND', status: 404 };
      if (!row.archivedAt) return { error: 'OPTION_NOT_ARCHIVED', status: 409 };
      database.prepare('UPDATE options SET archivedAt = NULL WHERE id = ?').run(id);
      return { ok: true };
    },
  };

  return model;
}

const defaultModel = createOptionsModel(db);
defaultModel.buildModel = createOptionsModel;
defaultModel.__test = { normalizeProgressiveOptionTiers };

module.exports = defaultModel;
