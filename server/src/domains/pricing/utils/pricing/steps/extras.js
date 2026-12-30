/**
 * STEP extras — ARTICLES (specs/pricing/pricing-components.md §3 rule 52).
 *
 * The option, custom option, engine-derived and resource lines of the stay, priced through the Articles head
 * with the free-units ledger.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney, toCents, allocateCents } = require('../../../../../shared/money');
const { computeAutoTimedOptionContext, getLateCheckoutNextNightReferencePrice, earlierTime, laterTime } = require('../timedOptions');
const articles = require('../articles');
const { createFreeUnitsLedger } = require('../allowances');
const { portionCap, clampPortions } = require('../../../../catalogue/utils/mealPortions');
const { buildBabyBedSupplementLine, isBabyBedOption } = require('../../../../catalogue/utils/babyBedSupplement');
const { discountLines, undiscountedNightsOf, nightsAfterDiscount } = require('../discounts');
const { extraLineKey, isPricedCustomLine } = require('../storedLines');
const { keyLines, lineRef, parseLineRef } = require('../lineKeys');
const { lockedUnitPriceOr } = articles;
const { resolveBathrobeCount } = require('../bathrobeCount');
const { splitForLine } = require('../../insuranceSplit');

// The ledger scope of the lines sold for the whole stay of a composed stay (composed-stay-shared-options rule 6): `stay:<optionId>`.
const STAY_SCOPE = 'stay';

// What an option line's `quantity` counts, when the summary has to say it
// (specs/design-system/review-2026-10-18-reservations.md rule 5; review F13:
// « Petit déjeuner ×3 » read as three portions when it meant three mornings). A breakfast counted by
// the day — placed on its mornings, or a plain per-night price — counts mornings; a breakfast still
// to plan counts portions and is left unnamed.
function withQuantityUnit(line, option) {
  if (!line || !option || option.autoOptionType !== 'breakfast' || line.toBeScheduled) return line;
  const placed = Array.isArray(line.cardOccurrences) && line.cardOccurrences.length > 0;
  const byDay = !option.showsPlanningCard && ['per_night', 'per_person_per_night'].includes(line.priceType || option.priceType);
  return placed || byDay ? { ...line, quantityUnit: 'morning' } : line;
}
// The figure the summary prints beside the line (specs/options/non-card-option-served-persons.md rule 29), the
// same reading as the fiche's field. A breakfast counted by the day says its mornings: the stay's for a
// count of people, the typed ones for a count of nights.
function withDisplayCount(line, nights) {
  if (!line) return line;
  const mornings = line.quantityUnit === 'morning' && line.servedPersons !== undefined;
  return { ...line, displayCount: mornings ? nights : (line.servedPersons ?? line.servedNights ?? line.quantity) };
}
// Option-driven planning cards (specs/options/option-planning-card.md §3.4). Parse the per-reservation
// selected occurrences (the checked moments) into a clean [{ date, time }] array. Accepts a stored
// JSON string or an array; drops entries without a valid ISO date. The length drives billedUnits.
function normalizeCardOccurrences(raw) {
  let list = raw;
  if (typeof raw === 'string') { try { list = JSON.parse(raw); } catch { list = []; } }
  if (!Array.isArray(list)) return [];
  return list
    // `done` is the planning-operational « préparé » flag (§3.5); preserved through pricing so a
    // reservation re-save doesn't reset it. It never affects billedUnits.
    .map((o) => ({ date: String(o?.date || '').slice(0, 10), time: String(o?.time || '').trim(), done: Boolean(o?.done) }))
    .filter((o) => /^\d{4}-\d{2}-\d{2}$/.test(o.date));
}


function storedSessionsOf(selected) {
  return Array.isArray(selected?.sessions) && selected.sessions.length > 0 ? { sessions: selected.sessions } : {};
}

const step = {
  id: 'extras',
  requires: [
    'adults', 'teens', 'equipmentSessions', 'clock',
    'autoOptionsInComplement', 'billableBabyBeds', 'cancellationInsuranceBase',
    'cancellationInsurancePriceOverride', 'cancellationInsuranceSplit', 'cancellationInsuranceExempt', 'channel', 'checkInTime', 'checkOutTime', 'composedStay', 'customOptions',
    'defaultOfferedOptionIds', 'endDate', 'families', 'isDirectBooking', 'lockedOptionLines', 'lockedOptionUnits',
    'lockedResourceLines', 'lockedResourceUnits', 'lockedTariff', 'nightlyBreakdown', 'nights', 'offeredOptionIds',
    'optionsById', 'persons', 'planningCardAsQuantity', 'resourcesById', 'rules', 'selectedOptions',
    'selectedResources', 'settings', 'startDate', 'typedDiscountPercent', 'discountTarget', 'discountFixedAmount', 'lineFacts', 'totalPrice', 'platform',
    'optionsByProperty', 'defaultOfferedByProperty', 'stayWide', 'earlyArrivalDueTime', 'lateDepartureDueTime', 'customFinalPrice', 'nightsFixedAmount', 'normalizedDiscountPercent',
  ],
  provides: [
    'accommodationDiscountShareCents', 'consumedMap', 'extrasDiscountCents', 'finalOptionLines', 'grantedFreeUnitsFor', 'optionsTotal',
    'resourceLines', 'resourcesTotal', 'soldGrantMap',
  ],
  apply(ctx) {
    const {
      adults, teens, equipmentSessions, clock,
      autoOptionsInComplement, billableBabyBeds, cancellationInsuranceBase,
      cancellationInsurancePriceOverride, cancellationInsuranceSplit, cancellationInsuranceExempt, channel, checkInTime, checkOutTime, composedStay, customOptions,
      defaultOfferedOptionIds, endDate, families, isDirectBooking, lockedOptionLines, lockedOptionUnits,
      lockedResourceLines, lockedResourceUnits, lockedTariff, nightlyBreakdown, nights, offeredOptionIds,
      optionsById, persons, planningCardAsQuantity, resourcesById, rules, selectedOptions,
      selectedResources, settings, startDate, typedDiscountPercent, discountTarget, discountFixedAmount, lineFacts, totalPrice, platform,
      optionsByProperty, defaultOfferedByProperty, stayWide, earlyArrivalDueTime, lateDepartureDueTime, customFinalPrice, nightsFixedAmount, normalizedDiscountPercent,
    } = ctx;

    // A unit override names an article (`<optionId>`) or one stored line (`line:<table>:<lineId>`); any other key — the « undefined » a
    // free line once produced — names nothing and is dropped, so it can never price a line (loop t16 S16-1).
    const unitOverridesOf = (map) => Object.fromEntries(Object.entries(map && typeof map === 'object' ? map : {})
      .filter(([key]) => /^\d+$/.test(key) || parseLineRef(key) != null));
    const optionUnitOverrides = unitOverridesOf(lockedOptionUnits);
    const resourceUnitOverrides = lockedResourceUnits || {};
    const offeredOptionIdSet = new Set((Array.isArray(offeredOptionIds) ? offeredOptionIds : []).map((id) => Number(id)));
    // Rule 85: an article sold twice is two stored lines. A line that names itself (`lineId`) reads ITS snapshot; a request that names
    // none addresses the article's first line, which is the only one a stay held before the second sale existed.
    const lockedByArticle = (lines, field) => {
      const byId = new Map();
      for (const line of Array.isArray(lines) ? lines : []) {
        const id = Number(line[field]);
        const held = byId.get(id);
        if (!held || (line.lineId != null && (held.lineId == null || Number(line.lineId) < Number(held.lineId)))) byId.set(id, line);
      }
      return byId;
    };
    const lockedByLineId = (lines) => new Map((Array.isArray(lines) ? lines : []).filter((line) => line.lineId != null).map((line) => [Number(line.lineId), line]));
    // Composed-stay-shared-options rule 3 — the lines sold for the whole stay (`stayWide`) have their own snapshots, apart from the fiche's own property lines.
    const heldOptionLines = Array.isArray(lockedOptionLines) ? lockedOptionLines : [];
    const isStayWideRow = (line) => Number(line.stayWide || 0) === 1;
    const lockedOptionsById = lockedByArticle(heldOptionLines.filter((line) => !isStayWideRow(line)), 'optionId');
    const lockedStayById = lockedByArticle(heldOptionLines.filter(isStayWideRow), 'optionId');
    const lockedResourcesById = lockedByArticle(lockedResourceLines, 'resourceId');
    const lockedOptionsByLine = lockedByLineId(lockedOptionLines);
    const lockedResourcesByLine = lockedByLineId(lockedResourceLines);
    const lineIdentity = (table, selectedLines) => {
      const identity = new Map();
      for (const entry of keyLines(table, selectedLines)) {
        if (!entry.first && entry.row.lineId != null) identity.set(entry.row, { lineId: Number(entry.row.lineId), lineKey: lineRef(table, entry.row.lineId) });
      }
      return (selected) => identity.get(selected) || {};
    };
    const optionIdentity = lineIdentity('reservation_options', Array.isArray(selectedOptions) ? selectedOptions : []);
    const resourceIdentity = lineIdentity('reservation_resources', Array.isArray(selectedResources) ? selectedResources : []);
    // A line the caller appends (`newLine`) is a sale of its own: the writer gives it no stored line's columns, and its number is the one it was priced under.
    const appendedOf = (selected) => (selected.newLine && selected.lineId != null ? { lineId: Number(selected.lineId), newLine: true } : {});
    // Multi-property-stays rule 17 — on a composed stay « offered » belongs to a line (propertyId, optionId): the line's own flag when it carries one, else
    // that property's default, never the page-wide set a one-property fiche reads.
    const isComposedLine = (propertyId) => propertyId != null && Boolean(optionsByProperty);
    const defaultOfferedOn = (propertyId, optionId) => (defaultOfferedByProperty && defaultOfferedByProperty.get(Number(propertyId)) || new Set()).has(Number(optionId));
    const isOfferedLine = (selected, optionId) => {
      // The forfait is never offered; a property's mandatory cleaning / linen is offered only when the property's default includes it (the server set it).
      if (selected.mandatory && propertyOf(selected) == null) return false;
      // A stay-wide line is offered only when the operator offers it: a « Comprise » at a property is free units, not an offer (rule 7).
      if (isStayLine(selected)) return selected.offered !== undefined && selected.offered !== null ? Boolean(Number(selected.offered)) : false;
      const propertyId = propertyOf(selected);
      if (isComposedLine(propertyId)) {
        return selected.offered !== undefined && selected.offered !== null ? Boolean(Number(selected.offered)) : defaultOfferedOn(propertyId, optionId);
      }
      return selected.lineId != null && selected.offered !== undefined ? Boolean(Number(selected.offered)) : offeredOptionIdSet.has(optionId);
    };
    const freeUnitsLedger = createFreeUnitsLedger({
      lockedTariff, optionsById, lockedOptionsById, isDirectBooking,
    });
    // Multi-property-stays rule 17 — the free units of a composed stay are each property's own: one ledger per property, over that property's catalogue and
    // the lines it sold, so a welcome pack granted to one property is never spent (or refused) on the other's.
    const propertyLedgers = new Map();
    // Rule 6 — the stay-wide lines share ONE allowance per article, keyed `stay:<optionId>`, over the summed grants of the included properties; the grant follows the
    // stay's composition, so a sold snapshot never freezes it (a property unticked since gives its units back to the pool).
    const stayLedger = stayWide ? createFreeUnitsLedger({
      lockedTariff,
      optionsById: stayWide.optionsById,
      lockedOptionsById: lockedStayById,
      isDirectBooking,
      scope: STAY_SCOPE,
      liveGrants: true,
    }) : null;
    const ledgerFor = (propertyId) => {
      if (propertyId === STAY_SCOPE && stayLedger) return stayLedger;
      if (!isComposedLine(propertyId)) return freeUnitsLedger;
      if (!propertyLedgers.has(propertyId)) {
        propertyLedgers.set(propertyId, createFreeUnitsLedger({
          lockedTariff,
          optionsById: optionsByProperty.get(propertyId) || new Map(),
          lockedOptionsById: lockedByArticle((Array.isArray(lockedOptionLines) ? lockedOptionLines : []).filter((line) => Number(line.propertyId) === propertyId), 'optionId'),
          isDirectBooking,
          scope: propertyId,
        }));
      }
      return propertyLedgers.get(propertyId);
    };
    const { soldGrantMap, consumedMap } = freeUnitsLedger;
    const grantedFreeUnitsFor = (optionId, propertyId) => ledgerFor(propertyId === STAY_SCOPE ? STAY_SCOPE : (propertyId != null ? Number(propertyId) : null)).grantedFreeUnitsFor(optionId);

    // Per-item routing (spec force-item-to-complement.md):
    //   `inComplement` flag → returned in each line so the client renders the chip and the
    //     accounting model attributes the line 100 % to the complément entry.
    //   `acompteContribTtc` / `soldeContribTtc` → snapshots captured by reservationsController
    //     .updatePayment on `*Paid` 0→1 flips, surfaced from the DB-side locked line. They drive
    //     the per-bucket attribution in accounting (no recomputation here — pure pass-through).
    // specs/sas/force-extras-complement-on-platform.md §3 — on a non-direct platform reservation (incl.
    // iCal imports), an extra DEFAULTS into the Complément bucket, but the operator can pull it back
    // out: an explicit per-line `inComplement` flag always wins. Only a freshly-added line that carries
    // no flag yet falls back to the platform default. Forced lines carry NULL contribs (they live
    // 100% in Complément, never in Acompte/Solde). The default keeps `complementAmount` correct so the
    // option price never leaks into the deposit/balance split when the line is in Complément.
    // specs/plugins/plugins-phase-p-productisation.md rule 45 — a counts-as-direct channel is a direct sale: no
    // platform default here.
    const forceExtrasToComplement = channel.platformSale;
    const resolveInComplement = (explicit) => (
      (explicit != null ? Number(explicit) : (forceExtrasToComplement ? 1 : 0)) ? 1 : 0
    );
    const pickContribsAndForce = (selected, locked) => {
      const explicit = (selected && selected.inComplement != null) ? selected.inComplement
        : (locked && locked.inComplement != null ? locked.inComplement : null);
      const inComplement = resolveInComplement(explicit);
      return {
        inComplement,
        acompteContribTtc: inComplement ? null : (locked && locked.acompteContribTtc != null ? Number(locked.acompteContribTtc) : null),
        soldeContribTtc: inComplement ? null : (locked && locked.soldeContribTtc != null ? Number(locked.soldeContribTtc) : null),
      };
    };
    // Override set for auto-option routing (parallel signal to selectedOptions[i].inComplement,
    // see the function-level comment on `autoOptionsInComplement`).
    const autoInComplementSet = new Set((Array.isArray(autoOptionsInComplement) ? autoOptionsInComplement : []).map(Number));

    const articleStay = {
      persons, nights, maxGuests: settings.articles.maxGuests, isDirectBooking, cancellationInsuranceBase,
    };
    // Multi-property-stays rules 15, 16 — on a composed stay a line sold on a property is priced from that property's catalogue and counts the people placed there.
    const placedOf = new Map(((composedStay && composedStay.optionProperties) || []).map((entry) => [Number(entry.propertyId), entry]));
    const propertyOf = (selected) => (optionsByProperty && selected.propertyId != null && selected.propertyId !== '' ? Number(selected.propertyId) : null);
    // A per-person line counts the people placed there, but can be raised up to the whole party (composed-stay-guest-lifecycle rule 3): the ceiling is never below it.
    // A « % du séjour » line sold on a property is a percentage of THAT property's accommodation, what its own one-property fiche would bill (composed-stay-solo-parity rule 1),
    // never of the whole stay: the composed base is spread over the occupied properties — the nights after the discount plus the surcharge each carries, exactly. Under a manual price
    // or a fixed amount the surcharges stay whole and the rest of the base is spread on the properties' nights and beds, the surcharge of each added back (composed-stay-shared-options
    // rule 7, amended 2026-12-09). Null when the property is not an occupied part.
    const nightsOfPart = (part) => roundMoney((part.nights || []).reduce((sum, night) => sum + Number(night.price || 0), 0));
    const insuranceBaseOf = (propertyId) => {
      const parts = (composedStay && composedStay.parts) || [];
      const part = parts.find((entry) => Number(entry.propertyId) === propertyId);
      if (!part || !part.occupied) return null;
      const nightsOnly = nightsOfPart(part);
      const surcharge = roundMoney(Math.max(0, Number(part.price || 0) - nightsOnly));
      if (Number.isFinite(customFinalPrice) || nightsFixedAmount != null) {
        const beds = ((composedStay && composedStay.extraBeds) || []).map((bed) => toCents(bed.pricePerPersonNight * (bed.adults + bed.children) * (Array.isArray(composedStay.nightly) ? composedStay.nightly.length : 0)));
        const surchargeCents = parts.map((entry) => toCents(Math.max(0, Number(entry.price || 0) - nightsOfPart(entry))));
        const surcharges = surchargeCents.reduce((sum, cents) => sum + cents, 0);
        const baseCents = toCents(cancellationInsuranceBase);
        // Composed-stay-shared-options rule 4 (2026-12-10): a base under the surcharges is spread on the surcharges alone, so the lines always add up to the stay-wide base.
        if (baseCents < surcharges) return roundMoney(allocateCents(Math.max(0, baseCents), surchargeCents)[parts.indexOf(part)] / 100);
        const shares = allocateCents(baseCents - surcharges, [...parts.map((entry) => toCents(nightsOfPart(entry))), ...beds]);
        return roundMoney(shares[parts.indexOf(part)] / 100 + surcharge);
      }
      return nightsAfterDiscount({
        discount: { percent: normalizedDiscountPercent }, accommodation: roundMoney(nightsOnly + surcharge), composedStay: { undiscountedNights: surcharge },
      });
    };
    // The processor prices the whole stay: a line sold on one property carries that property's share of it, the shares adding up to the stay-wide price to the cent (insurance-5).
    const sharesOf = (() => {
      if (cancellationInsurancePriceOverride == null) return null;
      // Only the properties that carry an insurance line share the price: one line on one of two occupied properties carries all of it.
      const carriers = new Set((Array.isArray(selectedOptions) ? selectedOptions : [])
        .filter((line) => { const option = propertyOf(line) != null && (optionsByProperty.get(propertyOf(line)) || new Map()).get(Number(line.optionId)); return option && Number(option.isCancellationInsurance || 0) === 1; })
        .map(propertyOf));
      const ids = [...placedOf.keys()].filter((id) => insuranceBaseOf(id) != null && (!carriers.size || carriers.has(id)));
      const bases = ids.map((id) => toCents(insuranceBaseOf(id)));
      if (!bases.some((cents) => cents > 0)) return null;
      const priceCents = allocateCents(toCents(cancellationInsurancePriceOverride), bases);
      const spread = (cents) => new Map(cents.map((value, index) => [ids[index], value]));
      // Rule 36 — the premium is spread over the PRICE shares (never over the bases again), so a line's premium never exceeds its price and the premiums add up to the processor's premium to the cent.
      const premium = Number(cancellationInsuranceSplit?.premium);
      return { price: spread(priceCents), premium: Number.isFinite(premium) && premium >= 0 ? spread(allocateCents(Math.min(toCents(premium), priceCents.reduce((a, b) => a + b, 0)), priceCents)) : null };
    })();
    const processorAmountOf = (lineProperty) => (sharesOf && sharesOf.price.has(lineProperty) ? sharesOf.price.get(lineProperty) / 100 : cancellationInsurancePriceOverride);
    const processorPremiumCentsOf = (lineProperty) => {
      if (cancellationInsuranceSplit == null) return null;
      return sharesOf && sharesOf.premium && sharesOf.premium.has(lineProperty) ? sharesOf.premium.get(lineProperty) : toCents(cancellationInsuranceSplit.premium);
    };
    const stayOf = (propertyId) => {
      if (propertyId == null || !placedOf.has(propertyId)) return articleStay;
      const base = insuranceBaseOf(propertyId);
      return {
        ...articleStay,
        persons: Math.max(0, Number(placedOf.get(propertyId).persons) || 0),
        maxGuests: Math.max(Number(articleStay.maxGuests) || 0, articleStay.persons),
        ...(base != null ? { cancellationInsuranceBase: base } : {}),
      };
    };
    // A line sold for the whole stay: it names no property, counts the whole party and is priced from the stay-wide catalogue.
    const isStayLine = (selected) => Boolean(stayWide) && Number(selected.stayWide || 0) === 1 && (selected.propertyId == null || selected.propertyId === '');
    const optionOf = (selected) => {
      if (isStayLine(selected)) return stayWide.optionsById.get(Number(selected.optionId));
      const propertyId = propertyOf(selected);
      if (propertyId == null) return optionsById.get(Number(selected.optionId));
      const catalogue = optionsByProperty.get(propertyId);
      return catalogue ? catalogue.get(Number(selected.optionId)) : undefined;
    };
    // The snapshot of a line: its own (`lineId`), else the article's first line SOLD ON THE SAME PROPERTY (a legacy line naming none belongs to the lead).
    const lockedOf = (selected, optionId, lineProperty) => {
      if (selected.lineId != null) return lockedOptionsByLine.get(Number(selected.lineId));
      if (lineProperty === STAY_SCOPE) return lockedStayById.get(optionId);
      if (lineProperty == null) return lockedOptionsById.get(optionId);
      const sameProperty = lockedByArticle((Array.isArray(lockedOptionLines) ? lockedOptionLines : []).filter((line) => Number(line.propertyId) === lineProperty), 'optionId');
      return sameProperty.get(optionId);
    };
    // One price through the Articles head: the families price, the head keeps the sold snapshot, the free units and « offert ».
    const quoteArticle = (request, stay = articleStay, allowance = freeUnitsLedger) => articles.quote({
      requests: [request], stayContext: stay, allowance, families,
    }).lines[0];
    // « Offert » on an amount fixed upstream (an engine-derived line, a custom line, a plugin-priced hour).
    const offeredOf = (ref, vatClass, totalPrice, offered) => quoteArticle({ ref, vatClass, priced: { totalPrice }, offered }).offeredFigures;

    // The units of a bathrobe row that the stay's sessions manage (per-person-equipment rule 20) belong to the article's first row that is not sold at arrival; a row sold at arrival
    // holds the session units it says (`sasSessionUnits`, none for the stay bathrobes of the SAS upsell). `previous` is what the STORED row holds for them: a quantity sent without
    // its stay part is measured against it.
    const sessionUnitsGiven = new Set();
    const soldAtArrivalIds = new Set(((equipmentSessions && equipmentSessions.sasLineIds) || []).map(Number));
    const isSoldAtArrival = (selected) => selected.lineId != null && soldAtArrivalIds.has(Number(selected.lineId));
    const sessionUnitsOf = (selected, optionId) => {
      if (isSoldAtArrival(selected)) {
        const held = Number(equipmentSessions && equipmentSessions.sasSessionUnits && equipmentSessions.sasSessionUnits[Number(selected.lineId)]) || 0;
        return { sessions: held, previous: held };
      }
      const units = Number(equipmentSessions && equipmentSessions.units && equipmentSessions.units[optionId]) || 0;
      const hasPrevious = equipmentSessions && equipmentSessions.previous && equipmentSessions.previous[optionId] !== undefined;
      const previous = hasPrevious ? Number(equipmentSessions.previous[optionId]) || 0 : units;
      if ((units <= 0 && previous <= 0) || sessionUnitsGiven.has(optionId)) return { sessions: 0, previous: 0 };
      sessionUnitsGiven.add(optionId);
      return { sessions: units, previous };
    };

    // The sessions' bathrobes are a row of the stay even before it is stored: the quote shows the row the save will write (preview = save).
    const sessionOnlyLines = !optionsByProperty && equipmentSessions && equipmentSessions.units
      ? Object.entries(equipmentSessions.units)
        .filter(([optionId, units]) => Number(units) > 0
          && Number(optionsById.get(Number(optionId))?.countsAsBathrobe || 0) === 1
          && !(Array.isArray(selectedOptions) ? selectedOptions : []).some((line) => Number(line.optionId) === Number(optionId) && !isSoldAtArrival(line)))
        .map(([optionId]) => ({ optionId: Number(optionId), quantity: 0, stayCount: 0, countFollowsParty: 0, sessionsOnly: true }))
      : [];
    // After arrival nothing follows the party any more (rule 5): the stored count stays as it was and the stale alert tells the operator.
    const afterArrival = clock != null && clock.arrivalExtrasBaseline != null && clock.arrivalExtrasBaseline !== '';

    const soldOutsideFiche = (selected) => selected.lineId != null && (
      isSoldAtArrival(selected)
      || Object.values(lineFacts || {}).some((fact) => fact.table === 'option' && Number(fact.lineId) === Number(selected.lineId) && ['sas', 'shop'].includes(fact.source)));

    const optionLines = [...(Array.isArray(selectedOptions) ? selectedOptions : []), ...sessionOnlyLines]
      .map((selected) => {
        const optionId = Number(selected.optionId);
        const option = optionOf(selected);
        if (!option) return null;
        const priceType = option.priceType || 'per_stay';
        const identity = optionIdentity(selected);
        const stayLine = isStayLine(selected);
        const lineProperty = stayLine ? STAY_SCOPE : propertyOf(selected);
        const stay = stayLine ? articleStay : stayOf(lineProperty);
        const placement = {
          ...(lineProperty != null && !stayLine ? { propertyId: lineProperty } : {}),
          ...(stayLine ? { stayWide: true } : {}),
          ...(selected.mandatory ? { mandatory: true } : {}),
        };
        // A line that names itself reads its own snapshot only: a line sold after the first has no snapshot yet and is priced at the catalogue.
        const locked = selected.sessionsOnly ? undefined : lockedOf(selected, optionId, lineProperty);
        const allowance = ledgerFor(lineProperty);
        const article = articles.makeArticle(option);
        const request = {
          article, locked, offered: isOfferedLine(selected, optionId), ...(selected.noFreeUnits ? { noFreeUnits: true } : {}),
          unitOverride: identity.lineKey != null && optionUnitOverrides[identity.lineKey] !== undefined ? optionUnitOverrides[identity.lineKey] : optionUnitOverrides[optionId],
        };

        // Option-driven planning card (specs/options/option-planning-card.md §3.4): the per-reservation
        // selected occurrences REPLACE the automatic nights/days path and drive the billed quantity:
        // billedUnits = occurrences × (persons when the option is per-person, else 1). An empty
        // selection means « not placed yet », NOT « not sold » — the option is removed by its switch
        // alone (specs/options/unscheduled-card-option.md rules 1 + 5).
        //
        // Because this path rebuilds the quantity from the occurrences it CANNOT use
        // `mergeLineWithLockedSnapshot` (which merges by units) — so the unit price is locked on its
        // own, from the booking's snapshot (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13bis).
        // Without it a tariff change re-priced the card options of reservations already sold and paid:
        // the raise landed in the mid-stay split as an end-of-stay complement nobody had agreed to.
        // The cancellation insurance is priced from the stay, not from occurrences: even if the
        // operator also ticked « carte planning » on it, the card path must not read its percentage
        // as a euro unit price, nor bill it per scheduled slot
        // (specs/payments/cancellation-insurance.md §3.1 rules 4 + 5bis).
        if (article.family === 'perUnit') {
          const perPerson = String(priceType).includes('per_person');
          const occurrences = normalizeCardOccurrences(selected.cardOccurrences);
          const asked = Math.max(0, Number(selected?.quantity || 0));
          // UNSCHEDULED — the option is taken, its moments are not placed yet
          // (specs/options/unscheduled-card-option.md rules 1, 3, 4). The line is NEVER dropped here: that
          // `return null` is what erased a breakfast the guest had already paid for, on the first save
          // of any reservation born on the website. Same decision as the hourly resources
          // (specs/resources/hourly-resource-quantity-and-sas-scheduling.md rules 1 + 3): the quantity sells the
          // prestation, the arrival SAS places it.
          // Switching the option OFF is the one and only way to remove it. An empty moment grid means
          // « not planned yet », never « not sold » (supersedes specs/options/option-planning-card.md §3.4).
          if (occurrences.length === 0 && asked <= 0) return null;
          const priced = quoteArticle({
            ...request,
            quantity: asked,
            occurrences,
            cardPersons: selected?.cardPersons,
            // PUBLIC/site flow: the visitor's quantity is the intent, counted in PORTIONS for a
            // per-person option — one breakfast, one cover, never séances to multiply by the party
            // (specs/site/site-meal-portions.md rule 1) — and held to what the stay can serve (rule 3).
            // Everywhere else the line keeps the portions it was sold at, so a replay that carries no
            // moment reproduces the amount instead of inventing one.
            portions: (sold) => (planningCardAsQuantity
              ? (perPerson
                ? clampPortions(asked, portionCap({
                  option, persons, nights, checkInTime, checkOutTime, property: settings.stayClock,
                }).cap)
                : { quantity: asked, clampedFrom: null })
              : { quantity: sold != null ? sold : asked, clampedFrom: null }),
          }, stay, allowance);
          if (!priced) return null;
          return {
            optionId,
            ...placement,
            ...identity,
            ...appendedOf(selected),
            title: option.title,
            titleEn: option.titleEn || null,
            ...priced.figures,
            ...priced.offeredFigures,
            ...pickContribsAndForce(selected, locked),
          };
        }

        // The bathrobe (specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis): a count the server defaults, bounds and keeps in step with the party.
        // On a composed stay a property's line counts the people placed there and that property's capacity (multi-property-stays rule 15), never the whole stay's.
        const placed = lineProperty != null && !stayLine ? placedOf.get(lineProperty) : null;
        const bathrobeSessions = Number(option.countsAsBathrobe || 0) === 1 ? sessionUnitsOf(selected, optionId) : null;
        const bathrobe = bathrobeSessions ? resolveBathrobeCount({
          asked: selected?.quantity,
          stayCount: selected?.stayCount,
          // A line sold at arrival or in the shop is a sale: its count never moves by itself (rule 5), whatever the flag says. After arrival no stored count follows the party.
          follows: soldOutsideFiche(selected) || (afterArrival && locked) ? 0 : selected?.countFollowsParty,
          adults: placed ? placed.adults : adults,
          teens: placed ? placed.teens : teens,
          persons: stay.persons,
          maxGuests: placed && Number(placed.maxGuests) > 0 ? Number(placed.maxGuests) : settings.articles.maxGuests,
          sessions: bathrobeSessions.sessions,
          previousSessions: bathrobeSessions.previous,
          storedQuantity: locked ? locked.quantity : null,
        }) : null;
        const quantity = bathrobe ? bathrobe.quantity : Math.max(0, Number(selected?.quantity || 0));
        if (quantity <= 0) return null;

        // `percent_of_stay` and the cancellation insurance (specs/payments/cancellation-insurance.md §3.1 rules 4-5bis, 13) are
        // stay-wide: the head forces the quantity to 1 and prices them from the accommodation actually charged.
        const priced = quoteArticle({
          ...request,
          quantity,
          cardPersons: selected?.cardPersons,
          cardNights: selected?.cardNights,
          stayWideAmount: stayLine ? cancellationInsurancePriceOverride : processorAmountOf(lineProperty),
        }, stay, allowance);
        if (!priced) return null;
        return {
          optionId,
          ...placement,
          ...identity,
          ...appendedOf(selected),
          title: option.title,
          titleEn: option.titleEn || null,
          ...priced.figures,
          ...priced.offeredFigures,
          ...(cancellationInsuranceExempt && Number(option.isCancellationInsurance || 0) === 1 ? {
            processorPriced: true,
            // Rule 36 — the split the VAT and the books read: the stored line's own, else the processor's, shared over the property lines.
            ...splitForLine({
              totalCents: toCents(priced.offeredFigures.totalPrice),
              premiumCents: stayLine ? (cancellationInsuranceSplit == null ? null : toCents(cancellationInsuranceSplit.premium)) : processorPremiumCentsOf(lineProperty),
              locked: locked && locked.followsProcessor ? undefined : locked,
              split: cancellationInsuranceSplit,
            }),
          } : {}),
          ...(bathrobe ? {
            countFollowsParty: bathrobe.countFollowsParty,
            stayCount: bathrobe.stayCount,
            sessionsCount: bathrobe.sessionsCount,
            countDefault: bathrobe.countDefault,
            countMax: bathrobe.countMax,
          } : {}),
          ...pickContribsAndForce(selected, locked),
        };
      })
      .filter(Boolean)
      .map((line) => withDisplayCount(withQuantityUnit(line, optionOf(line)), nights));

    // Custom option lines never have a persisted locked row keyed by optionId (their id rolls each
    // save), so the only source of `inComplement` / contribs is this input: a stored stay's replay
    // reads them from its rows (`buildReservationEngineInput`), a save carries them onto the posted
    // lines (`carryStoredCustomContribs`, specs/reservations/reservation-save-keeps-pricing.md rule 19). The fiche's
    // preview of a stored stay carries them too (arrival-complement-gap-lines rule 13): the gap reads them.
    const customOptionLines = (Array.isArray(customOptions) ? customOptions : [])
      .map((line, index) => {
        if (!isPricedCustomLine(line)) return null;
        const description = String(line?.description || '').trim();
        const amount = roundMoney(Math.max(0, Number(line?.amount || 0)));
        const offered = Boolean(line?.offered);
        const customOffered = offeredOf(`custom:${line?.customOptionId != null ? Number(line.customOptionId) : index + 1}`, 'options', amount, offered);
        return {
          isCustom: true,
          customOptionId: line?.customOptionId != null ? Number(line.customOptionId) : undefined,
          customKey: line?.customKey || `custom_${index + 1}`,
          title: description,
          offered,
          quantity: 1,
          unitPrice: amount,
          billedUnits: 1,
          priceType: 'per_stay',
          originalTotalPrice: customOffered.originalTotalPrice,
          totalPrice: customOffered.totalPrice,
          // Explicit flag wins; an unflagged custom line defaults to the platform routing (see resolveInComplement).
          inComplement: resolveInComplement(line?.inComplement != null ? line.inComplement : null),
          acompteContribTtc: resolveInComplement(line?.inComplement != null ? line.inComplement : null) ? null : (line?.acompteContribTtc != null ? Number(line.acompteContribTtc) : null),
          soldeContribTtc: resolveInComplement(line?.inComplement != null ? line.inComplement : null) ? null : (line?.soldeContribTtc != null ? Number(line.soldeContribTtc) : null),
        };
      })
      .filter(Boolean);

    const lineKeyOf = (line) => `${line.stayWide ? STAY_SCOPE : (line.propertyId != null && isComposedLine(Number(line.propertyId)) ? Number(line.propertyId) : '')}:${Number(line.optionId)}`;
    const selectedLineKeys = new Set(optionLines.map(lineKeyOf));
    // Multi-property-stays rules 16, 32 — a baby-bed line of a composed stay counts the cots of each property (typed on its tile, else the babies placed there), at that property's price; the timed
    // options (early arrival, late departure) stay the lead property's (rule 21), so they are read from the stay's own catalogue.
    // Each property bills its own cots from its own cot option, gated by that property's own verdict (`billableBabyBeds` of its entry), at the price it was sold at.
    const composedBabyBeds = composedStay && composedStay.optionProperties && optionsByProperty
      ? composedStay.optionProperties.flatMap((entry) => Array.from((optionsByProperty.get(Number(entry.propertyId)) || new Map()).values())
        .filter((option) => isBabyBedOption(option))
        .map((option) => ({
          option,
          propertyId: Number(entry.propertyId),
          babies: (entry.billableBabyBeds !== undefined ? Number(entry.billableBabyBeds) > 0 : billableBabyBeds > 0) ? Math.max(0, Number(entry.babyBeds ?? entry.babies) || 0) : 0,
        })))
      : null;
    // An engine-derived line keeps the snapshot of the row it was sold on: the stay's (`stayWide`) for the arrival and departure articles of a composed stay.
    // A timed line stored before the stay-wide flag (stayWide = 0) keeps its sold price: the stay's snapshot first, else the stored one (rule 4 price lock).
    const lockedAutoOf = (optionId) => (stayWide && stayWide.timedIds.has(optionId) ? (lockedStayById.get(optionId) ?? lockedOptionsById.get(optionId)) : lockedOptionsById.get(optionId));
    // Composed-stay-solo-parity rules 10-11 — « Arrivée anticipée » / « Départ tardif » of a composed stay: every included property bills its own, as on its own fiche (its own
    // article, default times, first night and night after the stay); the stay's single line is the sum, the detail per property riding along. null → the stay's own reading.
    // One merged line per timed type: the stay-wide article when one reaches the loop, else the first (the lead's); the others bill nothing of their own.
    const mergedTimedOption = new Map();
    if (stayWide && stayWide.timedProperties) {
      Array.from(optionsById.values())
        .filter((option) => Number(option.autoEnabled || 0) === 1 && option.autoOptionType && (stayWide.timedProperties.get(option.autoOptionType) || []).length > 0)
        .forEach((option) => {
          const kept = mergedTimedOption.get(option.autoOptionType);
          if (!kept || (!stayWide.timedIds.has(Number(kept.id)) && stayWide.timedIds.has(Number(option.id)))) mergedTimedOption.set(option.autoOptionType, option);
        });
    }
    const isMergedAway = (option) => mergedTimedOption.has(option.autoOptionType) && mergedTimedOption.get(option.autoOptionType) !== option;
    const perPropertyTimedLine = (option) => {
      const entries = stayWide && stayWide.timedProperties ? stayWide.timedProperties.get(option.autoOptionType) : null;
      if (!entries || entries.length === 0 || Number(option.autoEnabled || 0) !== 1) return null;
      const ownLockOf = (optionId) => (entries.length === 1 ? lockedAutoOf(optionId) : lockedOptionsById.get(optionId));
      const billed = entries.map((entry) => ({
        entry,
        line: computeAutoTimedOptionContext({
          // Rule 74 — a fixed price is the one the property's own article was sold at. The stay's stored row (`stayWide`) is the single line, the SUM of the properties:
          // it speaks for a property only when that property is the sole one billed. A row stored per article (before the flag) is that article's own price.
          option: String(entry.option.autoPricingMode || 'fixed') === 'fixed' && ownLockOf(Number(entry.option.id))
            ? { ...entry.option, price: lockedUnitPriceOr(ownLockOf(Number(entry.option.id)), Number(entry.option.price || 0)) }
            : entry.option,
          checkInTime: earlierTime(checkInTime, earlyArrivalDueTime),
          checkOutTime: laterTime(checkOutTime, lateDepartureDueTime),
          defaultCheckIn: entry.defaultCheckIn,
          defaultCheckOut: entry.defaultCheckOut,
          nightlyBreakdown: entry.nightlyBreakdown,
          lateCheckoutNextNightPrice: getLateCheckoutNextNightReferencePrice({ rules: entry.rules, endDate, stayNights: nights }),
        }),
      })).filter((b) => b.line);
      if (billed.length === 0) return null;
      const total = roundMoney(billed.reduce((sum, b) => sum + b.line.totalPrice, 0));
      return {
        ...billed[0].line,
        optionId: Number(option.id),
        title: option.title,
        titleEn: option.titleEn || null,
        unitPrice: total,
        totalPrice: total,
        autoExtraHours: roundMoney(Math.max(...billed.map((b) => b.line.autoExtraHours))),
        autoFullNightApplied: billed.every((b) => b.line.autoFullNightApplied),
        perProperty: billed.map((b) => ({ propertyId: b.entry.propertyId, propertyName: b.entry.propertyName, amount: b.line.totalPrice })),
      };
    };
    const autoOptionLines = [
      ...(composedBabyBeds || []).map(({ option, propertyId, babies }) => ({
        ...buildBabyBedSupplementLine({
          option,
          babyBeds: babies,
          unitPrice: lockedUnitPriceOr(lockedOf({}, Number(option.id), propertyId), Number(option.price || 0)),
        }),
        propertyId,
      })).filter((line) => line.optionId != null),
      ...Array.from(optionsById.values())
      .filter((option) => Number(option.autoEnabled || 0) === 1 && !(composedBabyBeds && isBabyBedOption(option)) && !isMergedAway(option))
      .map((option) => (
        // Two families of engine-derived options: the timed ones, priced against a reference night from
        // the actual check-in/out hour, and the baby-bed supplement, priced per cot for the stay.
        isBabyBedOption(option)
          ? buildBabyBedSupplementLine({
            option,
            babyBeds: billableBabyBeds,
            // A saved booking keeps the price it was sold at; the QUANTITY still follows the current
            // cot count (§3.4 rule 15 + §3.3 rule 12).
            unitPrice: lockedUnitPriceOr(lockedOptionsById.get(Number(option.id)), Number(option.price || 0)),
          })
          : (perPropertyTimedLine(option) || computeAutoTimedOptionContext({
            // A fixed auto price is the one the line was sold at (rule 74); a proportional one follows the time and the locked nights.
            option: String(option.autoPricingMode || 'fixed') === 'fixed' && lockedAutoOf(Number(option.id))
              ? { ...option, price: lockedUnitPriceOr(lockedAutoOf(Number(option.id)), Number(option.price || 0)) }
              : option,
            // Rule 16 — a surcharge paid for an earlier hour keeps being billed whatever later hour the stay now says.
            checkInTime: earlierTime(checkInTime, earlyArrivalDueTime),
            checkOutTime: laterTime(checkOutTime, lateDepartureDueTime),
            defaultCheckIn: settings.stayClock.defaultCheckIn || '15:00',
            defaultCheckOut: settings.stayClock.defaultCheckOut || '10:00',
            // A composed stay reads an early arrival (first night) and a late departure fallback (last night) against its lead property's nights, not the whole domain's.
            nightlyBreakdown: composedStay && composedStay.leadNightlyBreakdown && composedStay.leadNightlyBreakdown.length ? composedStay.leadNightlyBreakdown : nightlyBreakdown,
            lateCheckoutNextNightPrice: getLateCheckoutNextNightReferencePrice({
              rules,
              endDate,
              stayNights: nights,
            }),
          }))
      ))
      .filter(Boolean)
      // Rule 3 — « Arrivée anticipée » / « Départ tardif » of a composed stay is the stay's: one line, not a property's.
      .map((line) => (stayWide && stayWide.timedIds.has(Number(line.optionId)) ? { ...line, stayWide: true } : line)),
    ]
      .map((line) => {
        const optionId = Number(line.optionId);
        const composedLine = line.propertyId != null && isComposedLine(Number(line.propertyId));
        const locked = composedLine ? lockedOf({}, optionId, Number(line.propertyId)) : lockedAutoOf(optionId);
        // Auto-timed options (early check-in / late check-out) are priced from the ACTUAL
        // check-in/out time against the property's reference night. The reference night price is
        // already frozen upstream via the locked nightly breakdown, so the option is ALWAYS
        // recomputed from the current time — changing the arrival/departure time must reprice it,
        // even on an already-saved reservation. (Freezing it through the locked option snapshot was
        // the bug: the amount never moved when the operator changed the time; cf.
        // specs/pricing/timed-options-proportional-pricing.md §3 rule 6.) Only the routing flags fall back
        // to the locked snapshot. The baby-bed line resolved its own frozen unit price above, and
        // joins here to inherit the very same offered / Complément / contribs handling.
        // Auto-options can be flipped to Complément too (a common case: Adrien sometimes wants the
        // surcharge to land in the post-arrival bucket because it's collected on site). The override
        // list wins; falls back to the locked snapshot for already-saved reservations.
        const forced = forceExtrasToComplement || autoInComplementSet.has(optionId) || Boolean(locked?.inComplement);
        return {
          ...line,
          ...offeredOf(`option:${optionId}`, 'options', line.totalPrice, composedLine ? defaultOfferedOn(Number(line.propertyId), optionId) : offeredOptionIdSet.has(optionId)),
          inComplement: forced ? 1 : 0,
          acompteContribTtc: forced ? null : (locked?.acompteContribTtc != null ? Number(locked.acompteContribTtc) : null),
          soldeContribTtc: forced ? null : (locked?.soldeContribTtc != null ? Number(locked.soldeContribTtc) : null),
        };
      })
      .filter((line) => !selectedLineKeys.has(lineKeyOf(line)));

    // Render the summary in the same order as the main option list (catalog order = by title);
    // custom options keep their input order at the end.
    const byTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'fr');
    const finalOptionLines = [
      ...[...optionLines, ...autoOptionLines].sort(byTitle),
      ...customOptionLines,
    ].map((line) => (
      // A property-default « offered » option that is indeed offered → « Comprise » (included in the rate).
      line && !line.isCustom && !line.stayWide && line.offered && (line.propertyId != null && defaultOfferedByProperty
        ? (defaultOfferedByProperty.get(Number(line.propertyId)) || new Set()).has(Number(line.optionId))
        : defaultOfferedOptionIds.has(Number(line.optionId)))
        ? { ...line, includedInRate: true }
        : line
    ));

    const resourceLines = (Array.isArray(selectedResources) ? selectedResources : [])
      .map((selected) => {
        const resourceId = Number(selected.resourceId);
        const resource = resourcesById.get(resourceId);
        if (!resource) return null;
        const identity = resourceIdentity(selected);
        const lockedLine = selected.lineId != null ? lockedResourcesByLine.get(Number(selected.lineId)) : lockedResourcesById.get(resourceId);
        const hasExplicitOffered = selected?.offered !== undefined && selected?.offered !== null;
        const offered = hasExplicitOffered ? Boolean(selected?.offered) : Boolean(lockedLine?.offered);

        // One line through the Articles head, whatever its family. A `per_hour` line goes to the plugin-owned `hourly`
        // family (specs/plugins/plugins-phase-3c-hourly-resources.md rules 1-3): an UNSOLD line takes its amounts; a SOLD one goes
        // through the locked snapshot with its sold hours, never fewer, so placing them never re-prices it
        // (hourly-resource-quantity-and-sas-scheduling.md rules 30-31). The hours are billed after the free minutes of the lodging.
        // Rule 85: the lodging's free minutes of an hourly resource are the article's, taken once by its lines in order.
        const hourly = resource.priceType === 'per_hour';
        const freeLeft = hourly ? freeUnitsLedger.remainingFreeMinutesFor(resourceId, resource.freeMinutes) : resource.freeMinutes;
        const priced = quoteArticle({
          article: articles.makeArticle(hourly ? { ...resource, freeMinutes: freeLeft } : resource, { kind: 'resource' }),
          quantity: Math.max(0, Number(selected?.quantity || 0)),
          selected,
          locked: lockedLine,
          offered,
          startDate,
          endDate,
        });
        if (!priced) return null;
        if (hourly) freeUnitsLedger.takeFreeMinutes(resourceId, Math.min(freeLeft, Math.max(0, Math.round((Number(priced.figures.quantity) - Number(priced.figures.billedUnits)) * 60))));

        return {
          resourceId,
          ...identity,
          ...appendedOf(selected),
          name: resource.name,
          nameEn: resource.nameEn || null,
          // Billed units of one quantity on this stay: the fiche multiplies / divides by it, never recounts people and nights.
          unitMultiplier: articles.unitsPerQuantity(resource.priceType, persons, nights),
          ...priced.figures,
          // Without a live plugin, a line keeps the sessions it carries: they still say when the hours
          // sold are used (specs/plugins/plugins-phase-3c-hourly-resources.md rule 18).
          ...(priced.extra || storedSessionsOf(selected)),
          // Loop r4 R4-2 — the line's OWN rank origin (asked on the line, or carried from its stored column); never read off a session.
          ...(Number(selected.rankAfterMinutes) > 0 ? { rankAfterMinutes: Number(selected.rankAfterMinutes) } : {}),
          ...priced.offeredFigures,
          ...pickContribsAndForce(selected, lockedLine),
        };
      })
      .filter(Boolean)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'fr'));

    // Rules 16, 39, 40: a line's own discount, then the stay discount aimed at the extras (or at everything) shared out in cents.
    // A platform stay's gross pin supersedes the stay discount (rule 16): it covers only the lines outside the platform price (`inComplement`),
    // never the accommodation, whatever the target.
    const stayTarget = isDirectBooking || discountTarget === 'nights' ? discountTarget : 'extras';
    const discounted = discountLines({
      discount: { target: stayTarget, percent: typedDiscountPercent, amount: discountFixedAmount },
      covers: (line) => isDirectBooking || Number(line.inComplement || 0) === 1,
      accommodation: totalPrice - undiscountedNightsOf(composedStay, totalPrice),
      lines: [...finalOptionLines, ...resourceLines],
      facts: lineFacts,
      keyOf: extraLineKey,
    });
    const discountedOptionLines = discounted.lines.slice(0, finalOptionLines.length);
    const discountedResourceLines = discounted.lines.slice(finalOptionLines.length);

    const optionsTotal = roundMoney(discountedOptionLines.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0));
    const resourcesTotal = roundMoney(discountedResourceLines.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0));

    return {
      ...ctx,
      accommodationDiscountShareCents: discounted.accommodationShareCents,
      consumedMap, extrasDiscountCents: discounted.extrasDiscountCents, finalOptionLines: discountedOptionLines, grantedFreeUnitsFor,
      optionsTotal, resourceLines: discountedResourceLines, resourcesTotal, soldGrantMap,
    };
  },
};

module.exports = step;
module.exports.withQuantityUnit = withQuantityUnit;
module.exports.withDisplayCount = withDisplayCount;
module.exports.normalizeCardOccurrences = normalizeCardOccurrences;
module.exports.storedSessionsOf = storedSessionsOf;
