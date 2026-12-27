/**
 * What the SAS offers: upsell options, bath linen / bathrobe offers, option sales, departure items and
 * the arrival / departure seeds.
 * Part of the reservations model (specs/tech/architecture-boundaries.md rule 9): SQL and statements moved verbatim from
 * the former single factory; `ctx` carries the database and the helpers of the parts built before this one.
 */

const { isCleaningOption } = require('../../pricing/utils/cleaningOption');
const { END_OF_STAY_CLEANING_LABEL } = require('../utils/checkoutComplement');
const { priceOptionSale, priceCatalogueUpsell, billablePersons, buildSasSaleOffers, offeredSaleOptionIds } = require('../utils/sasOptionSale');
const { CATERING_CATEGORY } = require('../../catalogue/models/optionCategoriesMigration');
const { notDepartureCharge } = require('../utils/departureChargeLines');
const { realOfStoredLine, classifyStoredLines, isRecalled, paidLinesOf } = require('../utils/departureSasPlan');
const { buildModel: createOptionsModel } = require('../../catalogue/models/optionsModel');
const { dropBathLinenGhost } = require('../../catalogue/utils/bathLinenGhostLine');
const { hasLineId } = require('../utils/lineRowTarget');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');
const { roundMoneyStrict } = require('../../../shared/money');
const { BATHROBE_LABEL, BATH_LINEN_LABEL, endOfStayCollectedElsewhere, parseDetailLines, upsellIdsOf } = require('./reservationsModelShared');

const { platformCleaningPriceOf } = require('./platformCleaningPriceModel');
const { removalKeysOf } = require('../utils/addedGuestsOffer');
const storedGapKeys = (row) => {
  try { const keys = JSON.parse(row.complementOfferedGaps); return Array.isArray(keys) ? keys : []; } catch { return []; }
};

function build(ctx) {
  const { catalogue, database, detailRefKeyOf, model, sasFreeUnitsGrant, writeEndOfStayDetail } = ctx;

  return {
    // ── Arrival / Departure SAS (specs/sas/arrival-departure-sas.md §4.1) ──────────────
    // The two catalogue options the ARRIVAL SAS can sell (specs/sas/sas-upsells-activate-catalogue-option.md
    // §3.1): « Ménage » and « Linge de toilette ». Resolves, for each, the option id, the engine price
    // for THIS reservation (per-property override → the Articles head, on the option's own priceType)
    // and whether the reservation already carries it — distinguishing a row the SAS itself added
    // (`sasOrigin`, removable by re-running the SAS) from one the operator sold on the fiche.
    // Single source of truth for the SAS payload, the commit and the tests.
    // `counts` is what the SAS typed (`{ bathLinen: people served, bathrobe: units }`): absent, the count a line this SAS wrote holds, else the default (specs/linen/bathrobe-stay-option.md rules 4, 6).
    getSasUpsellOptions(reservationId, counts = {}) {
      const res = database.prepare(`
        SELECT id, propertyId, platform, adults, teens, children,
               (SELECT COALESCE(p.maxGuests, 0) FROM read_properties p WHERE p.id = reservations.propertyId) AS maxGuests,
               (SELECT COUNT(*) FROM reservation_nights rn WHERE rn.reservationId = reservations.id) AS nights
          FROM reservations WHERE id = ?
      `).get(reservationId);
      const empty = { optionId: null, unitPrice: 0, priceType: null, billedUnits: 0, totalPrice: 0, persons: 0, present: false, sasOrigin: false };
      if (!res) return { cleaning: { ...empty }, bathLinen: { ...empty }, bathrobe: { ...empty } };

      const persons = (Number(res.adults) || 0) + (Number(res.teens) || 0) + (Number(res.children) || 0);
      const nights = Number(res.nights) || 0;
      const linked = database.prepare(
        `SELECT optionId, quantity, cardPersons, COALESCE(sasArrivalOrigin, 0) AS sasArrivalOrigin,
          sasSessionUnits FROM reservation_options WHERE reservationId = ?`,
      ).all(reservationId);
      const equipmentArticles = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      // The sessions' units the arrival SAS sold are not on the fiche: they never hide the upsell, and are not its row.
      const soldForSessions = (row) => Number(row.sasArrivalOrigin) === 1 && (row.sasSessionUnits == null ? equipmentArticles.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0);
      const capacity = Math.max(persons, Number(res.maxGuests) || 0);
      const wholeCount = (value) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Math.max(1, Math.min(capacity, Math.floor(Number(value)))));

      const resolve = (autoOptionType) => {
        const opt = database.prepare('SELECT id, title, price, priceType FROM read_options WHERE autoOptionType = ? LIMIT 1').get(autoOptionType);
        if (!opt) return { ...empty, persons };
        const override = catalogue.optionPriceOverride(opt.id, res.propertyId);
        const platformPrice = autoOptionType === 'cleaning' ? platformCleaningPriceOf(database, res.propertyId, res.platform) : null;
        const unitPrice = roundMoneyStrict(platformPrice !== null ? platformPrice : override ? Number(override.price) : Number(opt.price || 0));
        const priceType = opt.priceType || 'per_stay';
        const rows = linked.filter((l) => Number(l.optionId) === Number(opt.id) && !soldForSessions(l));
        const own = rows.find((row) => Number(row.sasArrivalOrigin) === 1);
        const base = {
          optionId: opt.id,
          title: opt.title,
          unitPrice,
          priceType,
          present: rows.length > 0,
          sasOrigin: Boolean(own),
        };
        if (autoOptionType === 'bathroom_linen') {
          // The people served (default: the party, children included); a typed count equal to it is stored NULL and follows the party.
          const stored = own && own.cardPersons != null ? Number(own.cardPersons) : null;
          // Only a per-person bath linen has a count; priced otherwise it has none (maxCount 0 hides the field).
          const counted = priceType === 'per_person';
          const served = counted ? (wholeCount(counts.bathLinen) ?? wholeCount(stored) ?? persons) : persons;
          const { billedUnits, totalPrice } = priceCatalogueUpsell(opt, { unitPrice, persons: served, nights });
          return {
            ...base, billedUnits, totalPrice, persons: served, defaultCount: counted ? persons : 0, maxCount: counted ? capacity : 0, count: served, cardPersons: served === persons ? null : served,
          };
        }
        if (autoOptionType === 'bathrobe') {
          // Rule 9 — offerable when linked to the stay's property and not archived; a row this SAS wrote stays, so it can be undone.
          const offerable = database.prepare('SELECT 1 FROM read_options o JOIN read_property_options po ON po.optionId = o.id WHERE o.id = ? AND po.propertyId = ? AND o.archivedAt IS NULL').get(opt.id, res.propertyId);
          if (!own && !offerable) return { ...empty, persons };
          // Adults + teens, at least one; units of the article, `quantity` (the stay's own part, never the sessions' units).
          const byDefault = Math.max(1, (Number(res.adults) || 0) + (Number(res.teens) || 0));
          const count = wholeCount(counts.bathrobe) ?? wholeCount(own ? own.quantity : null) ?? byDefault;
          // The fiche's row holds the stay's bathrobes plus the units its sessions manage: only what it holds beyond the sessions' units hides the offer (rule 9, 7bis).
          const managed = require('../utils/sessionEquipment').managedByArticle(database, reservationId).get(Number(opt.id)) || 0;
          const ficheUnits = rows.filter((row) => Number(row.sasArrivalOrigin) !== 1).reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
          return {
            ...base, present: Boolean(own) || ficheUnits > managed, billedUnits: count, totalPrice: roundMoneyStrict(unitPrice * count), persons, defaultCount: byDefault, maxCount: capacity, count, quantity: count,
          };
        }
        const { billedUnits, totalPrice } = priceCatalogueUpsell(opt, { unitPrice, persons, nights });
        return { ...base, billedUnits, totalPrice, persons };
      };
      return { cleaning: resolve('cleaning'), bathLinen: resolve('bathroom_linen'), bathrobe: resolve('bathrobe') };
    },
    // The custom lines a previous arrival SAS wrote (the billed linen elements). Feeds the SAS history
    // snapshot (specs/sas/arrival-departure-sas.md §3.7).
    listSasArrivalCustomLines(reservationId) {
      // `offered` rides along so the history says « Taie d'oreiller ×2 (offert) » rather than showing
      // the price of a line the guest was never charged (specs/sas/sas-offer-complement-lines.md §3.5).
      return database.prepare('SELECT id, description, amount, COALESCE(offered, 0) AS offered FROM reservation_custom_options WHERE reservationId = ? AND sasArrivalOrigin = 1 ORDER BY sortOrder, id')
        .all(reservationId);
    },
    // The catalogue prestations the arrival SAS sold (petit déjeuner, restauration) — title, billed
    // units and amount for the history snapshot (specs/sas/sas-breakfast-and-catering-upsell.md §3.5).
    // The ménage and the linge de toilette carry their own history field, so they are excluded here.
    listSasArrivalOptionLines(reservationId) {
      const upsells = model.getSasUpsellOptions(reservationId);
      const excluded = upsellIdsOf(upsells);
      const equipmentArticles = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      return database.prepare(`
        SELECT ro.optionId AS optionId, o.title AS label, ro.billedUnits AS qty, ro.totalPrice AS amount,
               ro.quantity AS moments, ro.cardPersons AS cardPersons, ro.sasSessionUnits
          FROM reservation_options ro JOIN read_options o ON o.id = ro.optionId
         WHERE ro.reservationId = ? AND COALESCE(ro.sasArrivalOrigin, 0) = 1
         ORDER BY o.title
      `).all(reservationId)
        // The upsells have their own history field; the sessions' units sold at arrival of the same article are a sale like any other.
        .filter((row) => !excluded.has(Number(row.optionId)) || (row.sasSessionUnits == null ? equipmentArticles.has(Number(row.optionId)) : Number(row.sasSessionUnits) > 0))
        .map(({ sasSessionUnits, ...row }) => row)
        // « 1 moment × 2 pers. servies » — a reduced number of covers is a decision worth reading back
        // in the history (specs/options/card-option-served-persons.md §3.3 rule 15).
        .map(({ moments, cardPersons, ...row }) => (Number(cardPersons) > 0
          ? { ...row, detail: `${Number(moments) || 1} × ${Number(cardPersons)} pers. servies` }
          : row));
    },
    // « Is the cleaning already sold on this reservation? » — single source of truth for both SAS
    // ends (specs/sas/defer-arrival-complement-to-checkout.md §3.1 rule 1): a booked cleaning option, a
    // « Ménage » line added by the arrival SAS (custom option, no tag → matched by name), or a
    // property offering cleaning as a default. When true the guest is not responsible for the
    // end-of-stay cleaning: the arrival ménage page is hidden AND the departure one never bills.
    isCleaningSoldForReservation(reservationId) {
      const booked = database.prepare(`
        SELECT o.title AS title, o.autoOptionType AS autoOptionType
        FROM reservation_options ro JOIN read_options o ON ro.optionId = o.id
        WHERE ro.reservationId = ?
      `).all(reservationId);
      if (booked.some(isCleaningOption)) return true;
      const customs = database.prepare(`SELECT description AS title FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge(database)}`).all(reservationId);
      if (customs.some(isCleaningOption)) return true;
      const row = database.prepare('SELECT propertyId FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return false;
      try {
        return Boolean(database.prepare(`
          SELECT 1 FROM read_property_option_defaults d
          JOIN read_options o ON o.id = d.optionId
          WHERE d.propertyId = ? AND o.autoOptionType = 'cleaning' AND d.offered = 1 LIMIT 1
        `).get(Number(row.propertyId)));
      } catch { return false; }
    },
    // specs/sas/sas-cleaning-platform-price.md rules 1, 3 — the cleaning price the stay's platform bills, null when it bills none (catalogue price).
    getStayCleaningPrice(reservationId) {
      const row = database.prepare('SELECT propertyId, platform FROM reservations WHERE id = ?').get(reservationId);
      return row ? platformCleaningPriceOf(database, row.propertyId, row.platform) : null;
    },
    // Effective price of the cleaning option (autoOptionType='cleaning') for a property:
    // per-property override (property_option_prices) wins over the option's base price.
    // null when there is no cleaning option configured.
    // specs/sas/sas-cleaning-platform-price.md rule 1 — a platform that bills a cleaning fee prices it first.
    getCleaningPriceForProperty(propertyId, platform = null) {
      const opt = database.prepare("SELECT id, price FROM read_options WHERE autoOptionType = 'cleaning' LIMIT 1").get();
      if (!opt) return null;
      const platformPrice = platformCleaningPriceOf(database, propertyId, platform);
      if (platformPrice !== null) return roundMoneyStrict(platformPrice);
      const override = catalogue.optionPriceOverride(opt.id, propertyId);
      return roundMoneyStrict(override ? Number(override.price) : Number(opt.price || 0));
    },
    // specs/linen/sas-bath-linen-ghost-line.md — erase a `arrivalBathLinen` billing line wherever it is still
    // stored, recomputing the end-of-stay amount from the lines that remain. Returns true when it wrote.
    dropBathLinenGhostLine(reservationId) {
      const row = database.prepare('SELECT endOfStayComplementDetail FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return false;
      const cleaned = dropBathLinenGhost(row.endOfStayComplementDetail);
      if (!cleaned) return false;
      writeEndOfStayDetail(reservationId, cleaned.detail, model.getMidStaySettledNotes(reservationId));
      return true;
    },
    // Bath-linen upsell offer for the arrival SAS (specs/linen/sas-bath-linen-upsell.md §3.1). Resolves the
    // « Linge de toilette » option, applies the per-property price override, and prices it PER PERSON
    // exactly as the reservation engine (the Articles head, on the option's own priceType — `per_person`
    // → persons). `persons = adults + teens + children` (babies excluded, like pricing.js). Not offered
    // when the option is missing, already on the reservation, or the computed amount is ≤ 0.
    getBathLinenOfferForReservation(reservation) {
      const empty = { available: false, unitPrice: 0, priceType: null, persons: 0, nights: 0, amount: 0, label: BATH_LINEN_LABEL, defaultCount: 0, maxCount: 0 };
      if (!reservation) return empty;
      const alreadyTaken = (reservation.options || []).some((o) => o.autoOptionType === 'bathroom_linen');
      if (alreadyTaken) return empty;
      const opt = database.prepare("SELECT id, price, priceType FROM read_options WHERE autoOptionType = 'bathroom_linen' LIMIT 1").get();
      if (!opt) return empty;
      const override = catalogue.optionPriceOverride(opt.id, reservation.propertyId);
      const unitPrice = roundMoneyStrict(override ? Number(override.price) : Number(opt.price || 0));
      const priceType = opt.priceType || 'per_stay';
      const persons = Number(reservation.adults || 0) + Number(reservation.teens || 0) + Number(reservation.children || 0);
      const nights = Array.isArray(reservation.nights) ? reservation.nights.length : 0;
      const { totalPrice: amount } = priceCatalogueUpsell(opt, { unitPrice, persons, nights });
      const counted = priceType === 'per_person';
      const maxCount = counted ? Math.max(persons, Number(reservation.propertyMaxGuests) || 0) : 0;
      return {
        available: amount > 0, unitPrice, priceType, persons, nights, amount, label: BATH_LINEN_LABEL, defaultCount: counted ? persons : 0, maxCount,
      };
    },
    // The bathrobe upsell offer of the arrival SAS (specs/linen/bathrobe-stay-option.md rules 4, 9, 10): same shape as the bath linen's, the count being units of the article
    // (default adults + teens, at least 1; at most max(party, capacity)). Not offered when the option is not linked to the property, archived, already on the fiche, or priced 0.
    getBathrobeOfferForReservation(reservation) {
      const empty = {
        available: false, unitPrice: 0, priceType: null, persons: 0, nights: 0, amount: 0, label: BATHROBE_LABEL, defaultCount: 0, maxCount: 0, count: 0,
      };
      if (!reservation) return empty;
      const offer = model.getSasUpsellOptions(reservation.id).bathrobe;
      if (!offer.optionId || (offer.present && !offer.sasOrigin)) return empty;
      return {
        available: offer.totalPrice > 0,
        unitPrice: offer.unitPrice,
        priceType: offer.priceType,
        persons: offer.persons,
        nights: Array.isArray(reservation.nights) ? reservation.nights.length : 0,
        amount: offer.totalPrice,
        label: offer.title || BATHROBE_LABEL,
        defaultCount: offer.defaultCount,
        maxCount: offer.maxCount,
        count: offer.count,
      };
    },
    // Prestations the arrival SAS sells (specs/sas/sas-breakfast-and-catering-upsell.md §3.3): the
    // breakfast and the « Restauration » catalogue. The wizard sends INTENT — `[{ optionId,
    // occurrences }]` for a card option, `[{ optionId, units }]` otherwise — and everything priced is
    // resolved here: the catalogue row, the per-property price override, then the engine arithmetic
    // (utils/sasOptionSale.js). An option the operator sold from the fiche is skipped: the sale step
    // is hidden for it, and its money must never be re-routed to the complement. Anything else outside
    // the offer is dropped too (rule 15), but a line this SAS already sold stays its own, whatever the
    // catalogue became since (specs/sas/reopen-completed-sas.md rule 4).
    resolveSasOptionSales(reservationId, sales) {
      if (!Array.isArray(sales) || sales.length === 0) return [];
      const res = database.prepare(`
        SELECT reservations.id AS id, propertyId, platform, adults, teens, children, startDate, endDate,
               checkInTime, checkOutTime,
               COALESCE(p.maxGuests, 0) AS maxGuests,
               (SELECT COUNT(*) FROM reservation_nights rn WHERE rn.reservationId = reservations.id) AS nights
          FROM reservations
          LEFT JOIN read_properties p ON p.id = reservations.propertyId
         WHERE reservations.id = ?
      `).get(reservationId);
      if (!res) return [];
      const persons = billablePersons(res);
      const stay = {
        startDate: res.startDate,
        endDate: res.endDate,
        checkInTime: res.checkInTime || '15:00',
        checkOutTime: res.checkOutTime || '10:00',
      };
      const held = database
        .prepare(`SELECT optionId, COALESCE(sasArrivalOrigin, 0) AS sasArrivalOrigin
                  FROM reservation_options WHERE reservationId = ?`)
        .all(reservationId);
      // specs/resources/per-person-equipment.md rule 20 — the equipment article of a resource the stay holds is sold at arrival whatever the fiche carries of it (its managed row is not a sale).
      const equipment = require('../utils/sessionEquipment').equipmentArticles(database, reservationId);
      const fiche = new Set(held.filter((r) => Number(r.sasArrivalOrigin) !== 1 && !equipment.has(Number(r.optionId))).map((r) => Number(r.optionId)));
      const sellable = offeredSaleOptionIds(buildSasSaleOffers({
        reservation: { ...res, nights: Array.from({ length: Number(res.nights) || 0 }), options: held },
        options: createOptionsModel(database).listForProperty(res.propertyId),
        cateringCategory: CATERING_CATEGORY,
        maxPersons: Number(res.maxGuests) || 0,
      }));
      for (const line of held) if (Number(line.sasArrivalOrigin) === 1) sellable.add(Number(line.optionId));
      equipment.forEach((optionId) => sellable.add(optionId));
      const readOption = database.prepare('SELECT * FROM read_options WHERE id = ?');
      const grantOf = sasFreeUnitsGrant(reservationId, res);
      const out = [];
      const seen = new Set();
      for (const sale of sales) {
        const optionId = Number(sale?.optionId);
        if (!optionId || seen.has(optionId) || fiche.has(optionId) || !sellable.has(optionId)) continue;
        const option = readOption.get(optionId);
        if (!option) continue;
        const override = catalogue.optionPriceOverride(optionId, res.propertyId);
        const line = priceOptionSale(option, {
          unitPrice: override ? Number(override.price) : Number(option.price || 0),
          persons,
          nights: Number(res.nights) || 0,
          stay,
          occurrences: sale?.occurrences,
          units: sale?.units,
          // How many covers each moment serves (specs/options/card-option-served-persons.md §3.3 rule 12).
          servedPersons: sale?.persons,
          maxPersons: Number(res.maxGuests) || 0,
          freeUnits: grantOf(optionId),
        });
        if (!line) continue;
        seen.add(optionId);
        out.push({ ...line, title: option.title || 'Prestation' });
      }
      return out;
    },
    // The prestations this SAS already sold, as the intent that sells them again (what a plugin's step re-sends when the dialog's sale steps never ran, so its run drops none of them).
    storedSasSaleIntents(reservationId) {
      const upsells = model.getSasUpsellOptions(reservationId);
      const upsellIds = upsellIdsOf(upsells);
      return database.prepare(`SELECT optionId, billedUnits, quantity, cardOccurrences, cardPersons FROM reservation_options
        WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1 ORDER BY optionId`).all(reservationId)
        .filter((r) => !upsellIds.has(Number(r.optionId)))
        .map((r) => {
          let occurrences = null;
          try { occurrences = r.cardOccurrences ? JSON.parse(r.cardOccurrences) : null; } catch { occurrences = null; }
          return occurrences && occurrences.length
            ? { optionId: Number(r.optionId), occurrences, ...(r.cardPersons != null ? { persons: Number(r.cardPersons) } : {}) }
            : { optionId: Number(r.optionId), units: Number(r.billedUnits || r.quantity || 1) };
        });
    },
    // specs/sas/sas-arrival-total-server-side.md rules 6-7 — the arrival SAS sends INTENT for the lines it
    // writes as custom rows: a linen element by `itemId` + `qty` (priced here from « Facturables »), a
    // line kept from a previous run by its `customOptionId` (its stored amount is read, never sent).
    // Returns the complement items the planner and the commit take: `{ key, label, qty, unitPrice,
    // amount, offered }`. An unknown item, a non-positive quantity or a row that is not this SAS's own
    // is dropped.
    resolveSasArrivalItems(reservationId, { linenItems, keptLines } = {}) {
      const out = [];
      let priced = [];
      try { priced = database.prepare('SELECT id, label, price FROM read_linen_priced_items').all(); } catch { priced = []; }
      const byId = new Map(priced.map((i) => [Number(i.id), i]));
      for (const line of (Array.isArray(linenItems) ? linenItems : [])) {
        const item = byId.get(Number(line && line.itemId));
        const qty = Math.round(Number(line && line.qty) || 0);
        if (!item || !(qty > 0)) continue;
        const unitPrice = round2(item.price);
        const amount = round2(unitPrice * qty);
        if (!(amount > 0)) continue;
        out.push({
          key: `bed:${Number(item.id)}`, label: String(item.label).trim(), qty, unitPrice, amount, offered: Boolean(line.offered),
        });
      }
      const ownRow = database.prepare(`SELECT id, description, amount, quantity FROM reservation_custom_options
        WHERE id = ? AND reservationId = ? AND sasArrivalOrigin = 1 AND sasLineKey IS NULL`);
      const seen = new Set();
      for (const line of (Array.isArray(keptLines) ? keptLines : [])) {
        const id = Number(line && line.customOptionId);
        if (!id || seen.has(id)) continue;
        const row = ownRow.get(id, reservationId);
        if (!row || !(Number(row.amount) > 0)) continue;
        seen.add(id);
        const amount = round2(row.amount);
        const qty = Math.max(1, Math.round(Number(row.quantity) || 1));
        out.push({
          key: `kept:${id}`, label: String(row.description).trim(), qty, unitPrice: round2(amount / qty), amount, offered: Boolean(line.offered),
        });
      }
      return out;
    },
    // specs/sas/sas-departure-recap-server-side.md rules 6-9 — the departure SAS sends INTENT: the missing
    // linen by `itemId` + `qty`, the end-of-stay ménage as a yes/no, the stored lines by the key the
    // server issued. Returns the detail lines the planner and the commit take, in the order the commit
    // has always written them (ménage, linen, carried, preserved), each priced HERE from « Facturables »
    // and the property — `{ lineKey, label, qty, unitPrice, amount (real), offered, source?, key? }`.
    // An unknown item or a non-positive quantity is dropped; a key that no longer matches a stored line
    // is ignored, so that line is billed at its real price (rule 9).
    resolveSasDepartureItems(reservationId, {
      missingItems, cleaningCharged, cleaningOffered, storedLines,
    } = {}) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      if (!row) return [];
      const out = [];
      if (cleaningCharged && !model.isCleaningSoldForReservation(reservationId)) {
        const price = model.getCleaningPriceForProperty(row.propertyId, row.platform);
        if (price > 0) {
          out.push({
            lineKey: 'depCleaning', label: END_OF_STAY_CLEANING_LABEL, qty: 1, unitPrice: price, amount: price, offered: Boolean(cleaningOffered),
          });
        }
      }
      let priced = [];
      try { priced = database.prepare('SELECT id, label, price FROM read_linen_priced_items').all(); } catch { priced = []; }
      const byId = new Map(priced.map((i) => [Number(i.id), i]));
      const seen = new Set();
      for (const line of (Array.isArray(missingItems) ? missingItems : [])) {
        const id = Number(line && line.itemId);
        const item = byId.get(id);
        const qty = Math.round(Number(line && line.qty) || 0);
        if (!item || !(qty > 0) || seen.has(id)) continue;
        seen.add(id);
        const unitPrice = round2(item.price);
        const amount = round2(unitPrice * qty);
        if (!(amount > 0)) continue;
        out.push({
          lineKey: `dep:${id}`, label: String(item.label).trim(), qty, unitPrice, amount, offered: Boolean(line.offered),
        });
      }
      const { carried, preserved } = classifyStoredLines(
        parseDetailLines(row.endOfStayComplementDetail),
        new Set(priced.map((i) => String(i.label).trim())),
        END_OF_STAY_CLEANING_LABEL,
      );
      const decisions = new Map((Array.isArray(storedLines) ? storedLines : [])
        .filter((x) => x && x.key)
        .map((x) => [String(x.key), Boolean(x.offered)]));
      for (const { line, key } of [...carried, ...preserved]) {
        const offered = decisions.has(key) ? decisions.get(key) : Number(line.offered || 0) === 1;
        out.push({
          lineKey: key,
          label: line.label,
          qty: Number(line.qty || 1),
          unitPrice: Number(line.unitPrice || 0),
          amount: realOfStoredLine(line),
          ...(line.source ? { source: line.source } : {}),
          ...(line.key ? { key: line.key } : {}),
          offered,
        });
      }
      // Rule 4 — a line a collected end-of-stay complement already holds keeps the state it was paid in, whatever the draft says.
      const paid = paidLinesOf(endOfStayCollectedElsewhere(row), parseDetailLines(row.endOfStayComplementDetail));
      return out.map((line) => (paid.has(String(line.label).trim()) ? { ...line, offered: paid.get(String(line.label).trim()) } : line));
    },
    // The re-edit seed of the departure SAS (rule 12): what the stored detail says the operator decided,
    // read by the same classification as the planner. Served whatever `departureSasDoneAt` says: a row
    // stored before that marker existed, or a line written outside the SAS, must come back in the
    // dialog instead of being dropped by the next commit (the planner rebuilds those lines from intent).
    buildDepartureSeed(reservationId) {
      const row = database.prepare('SELECT * FROM reservations WHERE id = ?').get(reservationId);
      const seed = {
        missingItems: {}, cleaningCharged: false, extinguisherQty: {}, storedKeys: [], offeredKeys: [],
      };
      if (!row) return seed;
      let priced = [];
      try { priced = database.prepare('SELECT id, label, price FROM read_linen_priced_items').all(); } catch { priced = []; }
      const byLabel = new Map(priced.map((i) => [String(i.label).trim(), i]));
      const { carried, preserved, rebuilt } = classifyStoredLines(
        parseDetailLines(row.endOfStayComplementDetail), new Set(byLabel.keys()), END_OF_STAY_CLEANING_LABEL,
      );
      for (const { line, key } of [...carried, ...preserved]) {
        seed.storedKeys.push(key);
        if (Number(line.offered || 0) === 1) seed.offeredKeys.push(key);
      }
      {
        for (const { line, kind } of rebuilt) {
          const offered = Number(line.offered || 0) === 1;
          if (kind === 'extinguisher') {
            seed.extinguisherQty[String(line.repairKey)] = Math.max(1, Number(line.qty) || 1);
            if (offered) seed.offeredKeys.push(`ext:${String(line.repairKey)}`);
          } else if (kind === 'cleaning') {
            seed.cleaningCharged = !model.isCleaningSoldForReservation(reservationId);
            if (offered && seed.cleaningCharged) seed.offeredKeys.push('depCleaning');
          } else {
            const item = byLabel.get(String(line.label).trim());
            seed.missingItems[item.id] = Number(line.qty) || Math.max(1, Math.round(realOfStoredLine(line) / Number(item.price || 1)));
            if (offered) seed.offeredKeys.push(`dep:${item.id}`);
          }
        }
      }
      if (isRecalled({ amount: row.complementAmount, paid: row.complementPaid })) {
        const keyOf = detailRefKeyOf(reservationId);
        for (const l of model.buildArrivalComplementDetail(reservationId, { includeOffered: true, withLineIds: true }).detail) {
          if (Number(l.offered || 0) === 1 && l.ref) seed.offeredKeys.push(keyOf(l.ref));
        }
        seed.offeredKeys = removalKeysOf(seed.offeredKeys, row);
        seed.offeredKeys.push(...storedGapKeys(row));
      }
      return seed;
    },
    // Loop t6 S6-3 — the re-open seed of the ARRIVAL SAS: the keys of the complement lines already offered, by the recap's own key rule
    // (rule 85: `option:<id>` for an article's first line, `option:<id>:<lineId>` for a later one). The client seeded `option:<id>` for
    // every line, which the commit read as the article's FIRST line: two lines of one article, the second offered, swapped their gesture.
    buildArrivalSeed(reservationId) {
      const keyOf = detailRefKeyOf(reservationId);
      const offeredKeys = [];
      for (const l of model.buildArrivalComplementDetail(reservationId, { includeOffered: true, withLineIds: true }).detail) {
        if (Number(l.offered || 0) === 1 && l.ref) offeredKeys.push(keyOf(l.ref));
      }
      // The SAS's own upsell rows are seeded on their own keys (`cleaning`, `bathLinen`, `bed:`, `kept:`), never as a complement line.
      const ownRows = new Set([
        ...database.prepare(`SELECT ${hasLineId(database, 'reservation_options') ? 'lineId, ' : ''}optionId FROM reservation_options
          WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1`)
          .all(reservationId).map((x) => keyOf({ kind: 'option', id: x.optionId, lineId: x.lineId })),
        ...database.prepare('SELECT id FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1')
          .all(reservationId).map((x) => `custom:${Number(x.id)}`),
      ]);
      // specs/sas/offer-whole-complement.md rule 11 — the gap lines offered by a previous run read « ✓ Offert » again.
      const gapKeys = storedGapKeys(database.prepare('SELECT complementOfferedGaps FROM reservations WHERE id = ?').get(reservationId) || {});
      return { offeredKeys: [...removalKeysOf(offeredKeys.filter((key) => !ownRows.has(key)), model.getRow(reservationId)), ...gapKeys] };
    },
  };}

module.exports = { build };
