/**
 * The composer of a privatization (specs/reservations/domain-privatization.md rules 13-18): the price of the whole domain, built from the normal
 * engine's price of each property, the extra beds, and the tourist tax of each occupied property. It asks the core engine for each property
 * (`stayCompositionPart`, so it is never asked to compose again) and answers the composed stay the core's pipeline prices the fiche from.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');
const placementView = require('./placementView');

const { liveFeeOption, feeOptionId, FEE_TAG } = require('./feeOption');

const PLUGIN_ID = 'domain-privatization';
const DISPLAY = Object.freeze({ propertyLabel: 'Domaine entier', stayName: 'le domaine', stayNameEn: 'the estate', documentTitle: 'Privatisation du domaine', documentTitleEn: 'Estate privatization', propertyLabelEn: 'Entire estate', nameArticle: 'au' });

// Multi-property-stays rule 23 — a multi stay is named by its properties: « La Granja et Aventura Lodge », « La Granja, Estiva et Aventura Lodge ».
const joinNames = (names, and) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`);
function displayFor(mode, names) {
  if (mode !== 'multi') return DISPLAY;
  const fr = joinNames(names, 'et');
  const en = joinNames(names, 'and');
  return {
    propertyLabel: fr, stayName: fr, stayNameEn: en, documentTitle: 'Plusieurs logements', documentTitleEn: 'Several properties', propertyLabelEn: en,
    // Composed-stay-guest-lifecycle rule 10 — the names are kept as they are: « à La Granja et Estiva », never « au La Granja et Estiva ».
    nameArticle: 'à',
  };
}

const { roundMoney, toCents, fromCentsStrict } = sdk.coreModule('money');
const { allocateDiscount } = sdk.coreModule('pricing');
const { formatEuros } = sdk.coreModule('reservationLedger');

const hasNegotiatedPrice = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const nightsWord = (n) => `${n} nuit${n > 1 ? 's' : ''}`;
const wholeNumber = (value) => Math.max(0, Math.floor(Number(value) || 0));
// A bed count the operator typed (composed-stay-shared-options rule 13): null = none typed, the server suggests; anything else is kept as sent for the save to judge.
const typedBeds = (value) => (value === null || value === undefined || value === '' ? null : Number(value));

// Rules 12, 13 — the doubles and singles of one property's « Linge de lit » line: what was typed (lowered to the inventory), else the suggestion for the people placed there.
function bedsOf(row) {
  const people = row.adults + row.children;
  const maxDoubleBeds = wholeNumber(row.doubleBeds);
  const maxSingleBeds = wholeNumber(row.singleBeds);
  const suggested = sdk.core.reservations.suggestBeds(row.propertyId, { adults: row.adults, children: row.children, teens: 0 });
  const fit = (typed, max, fallback) => (Number.isFinite(typed) ? Math.max(0, Math.min(Math.floor(typed), max)) : fallback);
  const doubleBeds = fit(row.typedDoubleBeds, maxDoubleBeds, suggested.doubleBeds);
  const singleBeds = fit(row.typedSingleBeds, maxSingleBeds, suggested.singleBeds);
  const uncovered = Math.max(0, people - (2 * doubleBeds + singleBeds));
  return {
    doubleBeds,
    singleBeds,
    typed: Number.isFinite(row.typedDoubleBeds) || Number.isFinite(row.typedSingleBeds),
    suggested: { doubleBeds: suggested.doubleBeds, singleBeds: suggested.singleBeds },
    suggestedFor: people,
    maxDoubleBeds,
    maxSingleBeds,
    ...(uncovered > 0 ? { note: `${uncovered} ${uncovered > 1 ? 'personnes sans lit' : 'personne sans lit'}.` } : {}),
  };
}

// Rule 16bis — the negotiated price shared over the properties on their own prices (in cents), the remainder on the last one.
function negotiatedShares(prices, negotiated) {
  const total = prices.reduce((a, b) => a + b, 0);
  const target = toCents(negotiated);
  let given = 0;
  return prices.map((price, index) => {
    if (index === prices.length - 1) return target - given;
    const share = total > 0 ? Math.round((target * price) / total) : 0;
    given += share;
    return share;
  });
}

// One property's night prices, in cents, with its extra-guest surcharge spread over the nights (the remainder on the last).
function nightsWithSurcharge(nightly, surcharge) {
  const total = toCents(surcharge);
  const each = nightly.length ? Math.floor(total / nightly.length) : 0;
  return nightly.map((night, index) => ({
    date: String(night.date),
    seasonLabel: night.seasonLabel,
    pricingMode: night.pricingMode,
    cents: toCents(night.price) + each + (index === nightly.length - 1 ? total - each * nightly.length : 0),
  }));
}

// Rule 15 — what a property's own stay rules say, as information: the save goes through.
function infoOf(name, quote, multi = false) {
  const info = [];
  if (quote.minNightsBreached && !multi) info.push(`${name} : ${nightsWord(quote.requiredMinNights)} minimum`);
  if (quote.maxNightsBreached) info.push(`${name} : ${nightsWord(quote.requiredMaxNights)} maximum`);
  const { changeover } = quote;
  if (changeover && changeover.arrivalBreached) info.push(`${name} : arrivée le ${String(changeover.requiredArrivalDayLabel).toLowerCase()}`);
  if (changeover && changeover.departureBreached) info.push(`${name} : départ le ${String(changeover.requiredDepartureDayLabel).toLowerCase()}`);
  return info;
}

// What the save stores (parts, extra beds) rides each composition without joining the quote the client reads: it is looked up by the composition object.
const savedDetail = new WeakMap();
const detailOf = (composition) => savedDetail.get(composition) || null;

const peopleWord = (n, one, many) => `${n} ${n > 1 ? many : one}`;

// « 2 nuits · saison moyenne » — the line of a property, ready to print. Its extra-guest surcharge is a row of its own (composed-stay-solo-parity rule 5bis).
function propertyDetail(nights, count) {
  const seasons = [...new Set(nights.map((n) => n.seasonLabel).filter(Boolean))];
  const parts = [nightsWord(count)];
  if (seasons.length) parts.push(`saison ${seasons.join(', ')}`);
  return parts.join(' · ');
}

// Composed-stay-solo-parity rule 5bis — « 1 pers. au-delà de 10 incluses × 25,00 €/nuit × 2 nuits », or the tier phrase, the words of a one-property fiche.
function surchargeCaption(quote, nights) {
  const count = Number(quote.extraGuestInBrutCount ?? quote.extraGuestCount) || 0;
  const head = `${count} pers. au-delà de ${Number(quote.includedGuests) || 0} incluses`;
  if (quote.extraGuestTiersLabel) return `${head} — ${quote.extraGuestTiersLabel}`;
  const perNight = quote.extraGuestPriceUnit === 'per_night';
  return `${head} × ${formatEuros(Number(quote.extraGuestUnitPrice) || 0)}${perNight ? `/nuit × ${nightsWord(nights)}` : ''}`;
}

// « 10 adultes × 2 nuits × 1,20 € » when the tax is per person and night — the engine's own counts, read back, never recomputed; otherwise the
// engine's own reading of the percentage; « Aucun adulte » when nobody taxable sleeps there, instead of the engine's « 0,00 € × 0 adulte × … ».
function taxDetail(quote, share) {
  const adults = Number(quote.touristTaxAdultsCount || 0);
  const nights = Number(quote.touristTaxNights || 0);
  if (String(quote.touristTaxMode || '').startsWith('per_day') && adults > 0 && nights > 0 && toCents(quote.touristTaxTotal) === toCents(share)) {
    return `${peopleWord(adults, 'adulte', 'adultes')} × ${nightsWord(nights)} × ${formatEuros(Number(quote.touristTaxUnitAmount || 0))}`;
  }
  if (String(quote.touristTaxMode || '').startsWith('per_day') && adults === 0 && toCents(share) === 0) return 'Aucun adulte';
  return quote.touristTaxLabel || '';
}

// Rule 16ter — the composed accommodation after the fiche's discount, through the engine's own allocation (« Remise % » or « Remise € », on the nights or on
// everything; aimed at the extras it leaves the accommodation whole): the figure the card and the quote route total is what the save stores. The composed
// quote knows no sold line, so a discount on everything is shown on the accommodation alone.
function discountedSubtotal(subtotal, input, undiscounted = 0) {
  const target = ['extras', 'all'].includes(input.discountTarget) ? input.discountTarget : 'nights';
  const amount = input.discountFixedAmount === undefined || input.discountFixedAmount === null || input.discountFixedAmount === '' ? null : Number(input.discountFixedAmount);
  return roundMoney(allocateDiscount({
    discount: { percent: input.discountPercent, amount: Number.isFinite(amount) ? amount : null, target },
    accommodation: subtotal - undiscounted,
    lines: [],
  }).accommodation + undiscounted);
}

// Composed-stay-solo-parity rule 12 (amends rule 8) — one arrival and one departure for the event: the LATEST default check-in and the EARLIEST default check-out of the
// included properties, so the default times bill an early arrival or a late departure on none of them.
function defaultTimesOf(properties) {
  const ins = properties.map((p) => p.defaultCheckIn).filter(Boolean).sort();
  const outs = properties.map((p) => p.defaultCheckOut).filter(Boolean).sort();
  return { checkInTime: ins[ins.length - 1] || '15:00', checkOutTime: outs[0] || '10:00' };
}

// Whether a stored fiche already holds a « Forfait privatisation » line.
function storedHoldsFee(db, reservationId) {
  if (!reservationId) return false;
  return Boolean(db.prepare('SELECT 1 FROM read_reservation_options ro JOIN read_options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND o.autoOptionType = ? LIMIT 1')
    .get(Number(reservationId), FEE_TAG));
}

const EMPTY = Object.freeze({ nightly: [], touristTax: { total: 0, perProperty: [] }, composition: null });

function createComposer({ db, model, schedule }) {
  const { calculateReservationQuote } = sdk.coreModule('pricing');

  // Rule 32 — what one cot costs on a property: its own cot option's price, 0 when it bills none.
  function cotPriceOf(propertyId) {
    const option = sdk.coreModule('pricing').getApplicableOptions(db, Number(propertyId))
      .find((o) => String(o.autoOptionType || '') === 'baby_bed' && Number(o.autoEnabled || 0) === 1);
    return option ? Number(option.price) || 0 : 0;
  }

  // specs/options/baby-bed-count-independent.md rule 8 — the cots free on the dates for a stay over these properties (what the save's stock check will judge); null without dates.
  function cotsFreeFor(propertyIds, { startDate, endDate, excludeId = null }) {
    if (!startDate || !endDate || propertyIds.length === 0) return null;
    return sdk.coreModule('reservationsModel').getBabyBedAvailability(propertyIds, startDate, endDate, excludeId || null);
  }

  // The composition the engine input asks for: the one the fiche body carries (the plugin's), and the saved one.
  function compositionOf(input) {
    const body = input.stayComposition && input.stayComposition.plugin === PLUGIN_ID ? input.stayComposition : null;
    const stored = input.bookingId ? model.stored(input.bookingId) : null;
    return body || stored ? { body, stored } : null;
  }

  // `'multi'` (several chosen properties gathered on one fiche) or `'privatization'` (the whole domain): the body's, else the stored fiche's.
  const modeOf = (composition) => (composition.body ? (composition.body.mode === 'multi' ? 'multi' : 'privatization') : ((composition.stored && composition.stored.mode) || 'privatization'));

  function partInput(input, property, party, extra = {}) {
    return {
      db,
      propertyId: property.propertyId,
      startDate: input.startDate,
      endDate: input.endDate,
      // Rule 8bis — a part is quoted at its own default times: the event's arrival and departure are the composed stay's to judge, so a part never carries
      // an early-arrival / late-departure line that would swell the base of its percentage tax.
      checkInTime: null,
      checkOutTime: null,
      adults: party.adults,
      children: party.children,
      teens: 0,
      babies: party.babies,
      babyBeds: 0,
      bookingId: null,
      platform: 'direct',
      kind: input.kind || 'reservation',
      bookingDate: input.bookingDate || null,
      // Composed-stay-solo-parity rule 13 — when a legacy amount is stored too, the engine applies the amount and ignores the percentage: the part does the same.
      discountPercent: input.discountFixedAmount === undefined || input.discountFixedAmount === null || input.discountFixedAmount === '' || !Number.isFinite(Number(input.discountFixedAmount)) || Number(input.discountFixedAmount) <= 0 ? input.discountPercent : 0,
      discountTarget: input.discountTarget,
      stayCompositionPart: true,
      ...extra,
    };
  }

  /**
   * The rows the fiche is composed of: every property of the establishment, the largest first, ties by name (rule 28). `rows` are the ones priced — all of them in a
   * privatization (a property the body leaves out is closed without being occupied on a new fiche; on a saved one it is a property added after the booking, not part of
   * it), the chosen ones in multi mode (multi-property-stays rule 6, where `occupied` reads « chosen »); `all` lists every property for the tiles.
   */
  function rowsOf(composition, stay = null) {
    const mode = modeOf(composition);
    const multi = mode === 'multi';
    const given = new Map((composition.body ? composition.body.properties || [] : composition.stored.properties)
      .map((r) => [Number(r.propertyId), r]));
    const savedIds = composition.stored && !multi ? new Set(composition.stored.properties.map((r) => r.propertyId)) : null;
    const info = [];
    const all = [];
    model.establishmentProperties().forEach((property) => {
      if (savedIds && !savedIds.has(property.id)) {
        info.push(`${property.name} : ajouté après la réservation, non inclus`);
        return;
      }
      const row = given.get(property.id) || {};
      const occupied = multi ? Boolean(row.occupied) : (row.occupied === undefined ? !composition.body : Boolean(row.occupied));
      all.push({
        propertyId: property.id,
        name: property.name,
        maxGuests: property.maxGuests,
        maxBabies: property.maxBabies,
        singleBeds: property.singleBeds,
        doubleBeds: property.doubleBeds,
        cautionAmount: property.defaultCautionAmount,
        occupied,
        typedDoubleBeds: typedBeds(row.doubleBeds),
        typedSingleBeds: typedBeds(row.singleBeds),
        // Composed-stay-solo-parity rule 5quater — the surcharge of this property offered (the body's, else the stored row's).
        surchargeOffered: Boolean(row.extraGuestSurchargeOffered),
        adults: occupied ? wholeNumber(row.adults) : 0,
        children: occupied ? wholeNumber(row.children) : 0,
        babies: occupied ? wholeNumber(row.babies) : 0,
        // Rule 32 — the cots typed on the tile: null reads « one per baby placed here ».
        // A property that no longer qualifies (no cot, nobody it could serve) has no counter to fix it on: its typed number is dropped, as the placement does.
        babyBeds: occupied && placementRules.cotsTyped(row) && placementRules.cotsQualify({
          occupied, maxBabies: property.maxBabies, babies: wholeNumber(row.babies), children: wholeNumber(row.children),
        }) ? wholeNumber(row.babyBeds) : null,
        // Only a property that can show the counter needs its cot price: reading every property's catalogue is slow on a large establishment.
        cotPrice: occupied && Number(property.maxBabies) > 0 ? cotPriceOf(property.id) : 0,
      });
    });
    // specs/options/baby-bed-count-independent.md rule 8 — the one bound of a typed cot count: the cots free for the stay across the properties it occupies.
    const cotsFree = stay ? cotsFreeFor(all.filter((row) => row.occupied).map((row) => row.propertyId), stay) : null;
    all.forEach((row) => { row.cotsFree = cotsFree; });
    return {
      rows: multi ? all.filter((row) => row.occupied) : all, all, info, mode,
    };
  }

  // Multi mode has no extra bed (multi-property-stays rule 9, out of scope): what a body carries there is ignored.
  function extraBedsOf(composition, rows) {
    if (modeOf(composition) === 'multi') return [];
    const names = new Map(rows.map((r) => [r.propertyId, r.name]));
    return (composition.body ? composition.body.extraBeds || [] : composition.stored.extraBeds).map((bed) => ({
      id: bed.id ?? null,
      propertyId: Number(bed.propertyId),
      propertyName: names.get(Number(bed.propertyId)) || '',
      label: String(bed.label || '').trim(),
      beds: wholeNumber(bed.beds),
      adults: wholeNumber(bed.adults),
      children: wholeNumber(bed.children),
      pricePerPersonNight: Number.isFinite(Number(bed.pricePerPersonNight)) ? Math.max(0, Number(bed.pricePerPersonNight)) : 0,
    }));
  }

  // Rule 17 — a saved devis whose nights are locked replays each property's own stored nights and tariff.
  function lockOf(input, composition, propertyId) {
    if (!composition.stored || !Array.isArray(input.lockedNightlyBreakdown) || input.lockedNightlyBreakdown.length === 0) return {};
    const row = composition.stored.properties.find((r) => r.propertyId === propertyId);
    if (!row || !row.nights.length) return {};
    return { lockedNightlyBreakdown: row.nights, ...(row.tariffSnapshot ? { lockedTariff: row.tariffSnapshot } : {}) };
  }

  const defaults = () => sdk.coreModule('propertyOptionDefaultsModel').buildModel(db);

  /**
   * Multi-property-stays rule 17 — what each included property starts its option group with: its own `property_option_defaults` in multi mode (an option marked
   * « offered » is included in that group only), nothing in a privatization but the cleaning of each occupied property (pre-selected, billed, Q1).
   * → `[{ optionId, quantity, offered }]`.
   */
  // Multi: the property's defaults, as on its own fiche. Privatization (rule 17, amended 2026-12-07): its « Comprise » defaults stay offered, and its cleaning
  // is pre-selected — billed unless « Comprise ». The cleaning is the property's default one when it has one, never an archived article.
  function defaultsOf(mode, propertyId) {
    const listed = defaults().listForProperty(propertyId).map((d) => ({ optionId: Number(d.optionId), quantity: 1, offered: Boolean(d.offered), ...(d.countsAsBathrobe ? { countFollowsParty: 1 } : {}) }));
    if (mode === 'multi') return listed;
    const { isCleaningOption } = sdk.coreModule('cleaningOption');
    const cleanings = db.prepare(`SELECT o.* FROM read_options o JOIN read_property_options po ON po.optionId = o.id WHERE po.propertyId = ? AND o.archivedAt IS NULL ORDER BY o.id`)
      .all(propertyId).filter((option) => isCleaningOption(option));
    const cleaning = cleanings.find((option) => listed.some((d) => d.optionId === Number(option.id))) || cleanings[0];
    const included = listed.filter((d) => d.offered);
    if (!cleaning || included.some((d) => d.optionId === Number(cleaning.id))) return included;
    return [{ optionId: Number(cleaning.id), quantity: 1, offered: false }, ...included];
  }

  // Composed-stay-shared-options rule 3 — the ids of the articles read once for the whole stay: a property's own group never pre-selects them (the stay's group does, rule 8).
  const stayWideIds = () => {
    try { return new Set(db.prepare('SELECT id FROM read_options WHERE stayWide = 1').all().map((row) => Number(row.id))); } catch { return new Set(); }
  };

  // Multi-property-stays rule 12 — the strictest minimum of the chosen properties at the arrival, which the core judges the nights against (with « Forcer »).
  function minNightsOf(input, rows) {
    if (!input.startDate || rows.length === 0) return null;
    const strictest = sdk.coreModule('strictestMinNights').strictestMinNights(db, input.startDate, rows.map((row) => row.propertyId));
    return strictest ? {
      required: strictest.minNights, propertyId: strictest.propertyId, propertyName: strictest.propertyName, seasonLabel: strictest.seasonLabel,
    } : null;
  }

  function compose({ input }) {
    const composition = compositionOf(input);
    if (!composition) return null;
    const { rows, info, mode } = rowsOf(composition, { startDate: input.startDate, endDate: input.endDate, excludeId: input.bookingId });
    const multi = mode === 'multi';
    const extraBeds = extraBedsOf(composition, rows);
    const party = { adults: wholeNumber(input.adults), children: wholeNumber(input.children), babies: wholeNumber(input.babies) };
    const negotiated = hasNegotiatedPrice(input.customPrice) ? Number(input.customPrice) : null;

    // Composed-stay-solo-parity rule 1 (amends domain-privatization rule 13) — every property, in a privatization as in multi mode (multi rule 10), is priced for the
    // people placed there: the price its own one-property fiche would show, its extra-guest surcharge included. A property « Bloqué seulement » has nobody placed: its base price.
    const priced = [];
    for (const row of rows) {
      const partParty = { adults: row.adults, children: row.children, babies: row.babies };
      const quote = calculateReservationQuote(partInput(input, row, partParty, {
        ...lockOf(input, composition, row.propertyId),
        extraGuestSurchargeOffered: row.surchargeOffered,
      }));
      if (quote && !quote.error) {
        if (!(quote.nights > 0)) return EMPTY;
        const nights = nightsWithSurcharge(quote.nightlyBreakdown, quote.extraGuestSurcharge || 0);
        const baseCents = quote.nightlyBreakdown.reduce((sum, n) => sum + toCents(n.price), 0);
        priced.push({
          row, quote, nights, amount: nights.reduce((sum, n) => sum + n.cents, 0), baseCents,
        });
        info.push(...infoOf(row.name, quote, multi));
      }
    }
    if (priced.length === 0) return EMPTY;

    const nightCount = priced[0].nights.length;
    const nightly = priced[0].nights.map((first, index) => ({
      date: first.date,
      seasonLabel: first.seasonLabel || 'Standard',
      pricingMode: first.pricingMode || 'fixed',
      cents: priced.reduce((sum, p) => sum + (p.nights[index] ? p.nights[index].cents : 0), 0),
    }));

    // Rule 14 — an extra bed: people × nights × price per person per night.
    const bedLines = extraBeds.map((bed, index) => {
      const people = bed.adults + bed.children;
      const perNight = toCents(bed.pricePerPersonNight) * people;
      nightly.forEach((night) => { night.cents += perNight; });
      return {
        kind: 'extraBed',
        key: bed.id != null ? `extra-bed-${bed.id}` : `extra-bed-new-${index}`,
        id: bed.id,
        label: placementRules.isUntypedBedLabel(bed.label) ? placementRules.DEFAULT_BED_LABEL : bed.label,
        ...(placementRules.isUntypedBedLabel(bed.label) ? { labelEn: placementRules.DEFAULT_BED_LABEL_EN } : {}),
        detail: `${people} pers. × ${nightsWord(nightCount)} × ${formatEuros(bed.pricePerPersonNight)} · sans taxe`,
        tag: 'Appoint',
        propertyId: bed.propertyId,
        propertyName: bed.propertyName,
        people,
        nights: nightCount,
        pricePerPersonNight: bed.pricePerPersonNight,
        amount: fromCentsStrict(perNight * nightCount),
      };
    });

    // Rule 21ter — on the devis PDF a blocked-only property is part of the « Forfait privatisation »: its line names the option it folds into.
    const foldInto = multi ? null : feeOptionId(db);
    // Rules 5bis, 5quater — the property's line carries its nights; its extra-guest surcharge is the row under it, offered or not (an offered one bills nothing).
    const propertyLines = priced.flatMap((p) => {
      const original = roundMoney(p.quote.extraGuestSurchargeOriginal || 0);
      const line = {
        kind: 'property',
        key: `property-${p.row.propertyId}`,
        propertyId: p.row.propertyId,
        label: p.row.name,
        detail: propertyDetail(p.nights, nightCount),
        tag: multi ? 'Choisi' : (p.row.occupied ? 'Occupé' : 'Bloqué seulement'),
        nights: nightCount,
        amount: fromCentsStrict(p.baseCents),
        occupied: p.row.occupied,
        status: multi ? 'Choisi' : (p.row.occupied ? 'Occupé' : 'Bloqué seulement'),
        ...(foldInto !== null && !p.row.occupied ? { foldIntoOptionId: foldInto } : {}),
      };
      if (!(original > 0)) return [line];
      return [line, {
        kind: 'extraGuests',
        key: `extra-guests-${p.row.propertyId}`,
        propertyId: p.row.propertyId,
        propertyName: p.row.name,
        label: `Surcoût voyageurs — ${p.row.name}`,
        detail: surchargeCaption(p.quote, nightCount),
        count: Number(p.quote.extraGuestInBrutCount ?? p.quote.extraGuestCount) || 0,
        included: Number(p.quote.includedGuests) || 0,
        nights: nightCount,
        amount: original,
        offered: Boolean(p.row.surchargeOffered),
      }];
    });
    // Composed-stay-solo-parity rule 1 — what a property bills for its extra guests is no night of its price: « Remise % » leaves it whole, like on a one-property fiche.
    const undiscounted = fromCentsStrict(priced.reduce((sum, p) => sum + toCents(p.quote.extraGuestSurcharge || 0), 0));
    const subtotal = fromCentsStrict([...propertyLines, ...bedLines].reduce((sum, line) => sum + (line.offered ? 0 : toCents(line.amount)), 0));

    // Rules 16bis, 18 — the tax of each occupied property, on the people placed there, with its own mode and rate.
    // The extra beds weigh in the proration on their own price and owe no tax: their part of the negotiated price is not a property's base.
    const bedCents = bedLines.map((line) => toCents(line.amount));
    // Composed-stay-solo-parity rule 4 (amended 2026-12-09) — a negotiated price replaces the nights, as a manual price does on a one-property fiche: the extra-guest surcharge stays
    // what it is and is never a percentage base. The shares are therefore those of the nights, the negotiated price less the surcharges spread on the properties' own nights.
    const surchargeCents = priced.reduce((sum, p) => sum + p.amount - p.baseCents, 0);
    const shares = negotiated === null ? null
      : negotiatedShares([...priced.map((p) => p.baseCents), ...bedCents], fromCentsStrict(Math.max(0, toCents(negotiated) - surchargeCents)));
    // `stayShares` (cents per priced property, or null) is the nights' part of a stay discount each property carries: a percentage-mode part is re-quoted on its lowered
    // base, the way its own one-property fiche would be (composed-stay-solo-parity rule 4); a per-person part is the same figure.
    // Grouped-platform-listings rule 16 — under a platform's pinned rent `pinnedShares` (cents per priced property) replaces the negotiated shares as each property's base.
    const taxRowsOf = (stayShares = null, pinnedShares = null, partyOf = (p) => ({ adults: p.row.adults, children: p.row.children, babies: p.row.babies })) => {
      const rows = [];
      const taxShares = pinnedShares || shares;
      priced.forEach((p, index) => {
        if (!p.row.occupied) return;
        // Composed-stay-solo-parity rule 4 — without a negotiated price the part is already quoted for the people placed there: its tax is the one its own fiche computes.
        // Under a negotiated price the base is the nights of the property's share of it, the tax re-quoted on that base.
        const lowered = stayShares && stayShares[index] > 0 && String(p.quote.touristTaxMode || '').startsWith('percentage');
        const party = partyOf(p);
        const asPlaced = party.adults === p.row.adults && party.children === p.row.children;
        let quote = p.quote;
        if (taxShares || lowered || !asPlaced) {
          const base = taxShares ? taxShares[index] : toCents(p.quote.touristTaxBaseBeforeDeduction || 0);
          const customPrice = fromCentsStrict(Math.max(0, base - (lowered ? stayShares[index] : 0)));
          quote = calculateReservationQuote(partInput(
            input,
            p.row,
            party,
            { ...lockOf(input, composition, p.row.propertyId), customPrice: taxShares || lowered ? customPrice : undefined },
          ));
        }
        const share = quote && !quote.error ? roundMoney(quote.touristTaxTotal || 0) : 0;
        rows.push({
          propertyId: p.row.propertyId,
          propertyName: p.row.name,
          adults: party.adults,
          children: party.children,
          teens: 0,
          babies: party.babies,
          share,
          label: `Taxe de séjour — ${p.row.name}`,
          detail: quote && !quote.error ? taxDetail(quote, share) : '',
          amount: share,
        });
      });
      return rows;
    };
    // Rule 15 — a platform's pinned rent (euros) shared over the properties on their tariff prices, the extra beds (their own price) taken out first: cents per priced property.
    const bedsTotalCents = bedCents.reduce((sum, cents) => sum + cents, 0);
    const pinSharesOf = (euros) => negotiatedShares(priced.map((p) => p.baseCents), fromCentsStrict(Math.max(0, toCents(euros) - bedsTotalCents)));
    // The property's nights follow its share: spread on their tariff prices, the remainder on the last night.
    const pinnedNightsOf = (p, shareCents) => {
      const nightsOf = p.quote.nightlyBreakdown;
      if (shareCents === null || shareCents === undefined) {
        return nightsOf.map((n) => ({ date: n.date, seasonLabel: n.seasonLabel, pricingMode: n.pricingMode, price: n.price }));
      }
      const spread = negotiatedShares(nightsOf.map((n) => toCents(n.price)), fromCentsStrict(shareCents));
      return nightsOf.map((n, i) => ({ date: n.date, seasonLabel: n.seasonLabel, pricingMode: n.pricingMode, price: fromCentsStrict(spread[i]) }));
    };
    // The party of one property the platform billed: the first `paid` people placed, properties in the composer's order (the largest first) — the platform sold one party, the
    // placement is ours. → [{ adults, persons }] per priced property.
    const paidPartyOf = (paidGuests, paidAdults) => {
      let left = Math.max(0, Math.floor(Number(paidGuests)) || 0);
      let adultsLeft = paidAdults == null ? Infinity : Math.max(0, Math.floor(Number(paidAdults)) || 0);
      return priced.map((p) => {
        const persons = Math.min(p.row.adults + p.row.children, left);
        left -= persons;
        const adults = Math.min(p.row.adults, persons, adultsLeft);
        adultsLeft -= adults;
        return { adults, persons };
      });
    };
    // Rule 17 — what the guests added since the statement owe, property by property: the surcharge of the live party less the surcharge of the party paid on the platform.
    const addedGuests = (paidGuests) => {
      const paid = paidPartyOf(paidGuests, null);
      const perProperty = priced.map((p, index) => {
        const live = p.quote;
        let paidQuote = null;
        if (paid[index].persons > 0 && paid[index].persons < p.row.adults + p.row.children) {
          paidQuote = calculateReservationQuote(partInput(input, p.row, { adults: paid[index].persons, children: 0, babies: p.row.babies }, {
            ...lockOf(input, composition, p.row.propertyId), extraGuestSurchargeOffered: false,
          }));
        }
        const none = paid[index].persons >= p.row.adults + p.row.children;
        const inBrut = none ? Number(live.extraGuestSurchargeOriginal || 0) : (paidQuote ? Number(paidQuote.extraGuestSurchargeOriginal || 0) : 0);
        const inBrutCount = none ? Number(live.extraGuestCount || 0) : (paidQuote ? Number(paidQuote.extraGuestCount || 0) : 0);
        const original = Math.max(0, roundMoney(Number(live.extraGuestSurchargeOriginal || 0) - inBrut));
        return {
          propertyId: p.row.propertyId,
          propertyName: p.row.name,
          count: Math.max(0, Number(live.extraGuestCount || 0) - inBrutCount),
          original,
          offered: Boolean(p.row.surchargeOffered),
        };
      });
      const sum = (pick) => roundMoney(perProperty.reduce((total, row) => total + pick(row), 0));
      return {
        perProperty,
        count: priced.reduce((total, p) => total + Number(p.quote.extraGuestCount || 0), 0),
        complementCount: perProperty.reduce((total, row) => total + row.count, 0),
        original: sum((row) => row.original),
        surcharge: sum((row) => (row.offered ? 0 : row.original)),
      };
    };
    // Rule 17 — the tax of the party the platform billed, on the same bases as the live party's, and the tax the added guests owe on top.
    const paidPartyTax = ({ paidGuests, paidAdults, taxBase = null }) => {
      const pinnedShares = taxBase == null ? null : pinSharesOf(taxBase);
      const paid = paidPartyOf(paidGuests, paidAdults);
      const live = taxRowsOf(null, pinnedShares);
      const asPaid = taxRowsOf(null, pinnedShares, (p) => {
        const mine = paid[priced.indexOf(p)];
        return { adults: mine.adults, children: Math.max(0, mine.persons - mine.adults), babies: p.row.babies };
      });
      const paidTotal = totalOf(asPaid);
      return { paidTotal, added: Math.max(0, roundMoney(totalOf(live) - paidTotal)) };
    };
    const totalOf = (rows) => fromCentsStrict(rows.reduce((sum, row) => sum + toCents(row.share), 0));
    const perProperty = taxRowsOf();
    const taxTotal = totalOf(perProperty);

    // Rules 13, 15-17, 19 — the options sold property by property, the mandatory forfait of a privatization, the sum of the cautions.
    const held = priced.filter((p) => p.row.occupied);
    // Rule 13 — the forfait is pre-added to a privatization that is not stored yet, or whose stored lines already hold it: a stored privatization without it never
    // gets it, whatever the body (the client re-sends the composition on every load), even on a re-save.
    const fee = !multi && composition.body && (!composition.stored || storedHoldsFee(db, input.bookingId)) ? liveFeeOption(db) : null;
    const stayWide = stayWideIds();
    const optionProperties = held.map((p) => ({
      propertyId: p.row.propertyId,
      persons: p.row.adults + p.row.children,
      adults: p.row.adults,
      children: p.row.children,
      babies: p.row.babies,
      // Rule 32 — the cots of this property: what it bills, and whether the operator typed them (the cot gate then reads this number, not the stay's).
      babyBeds: placementRules.cotsOf(p.row),
      cotsTyped: placementRules.cotsTyped(p.row),
      defaultOptionIds: defaultsOf(mode, p.row.propertyId).map((d) => d.optionId),
      defaultOfferedOptionIds: defaultsOf(mode, p.row.propertyId).filter((d) => d.offered).map((d) => d.optionId),
      freeUnits: multi,
    }));
    const optionGroups = held.map((p) => ({
      propertyId: p.row.propertyId,
      name: p.row.name,
      adults: p.row.adults,
      children: p.row.children,
      babies: p.row.babies,
      persons: p.row.adults + p.row.children,
      beds: { ...bedsOf(p.row), cots: placementView.cotsOf(p.row) },
      defaults: defaultsOf(mode, p.row.propertyId).filter((d) => !stayWide.has(d.optionId)),
    }));
    const cautionAmount = roundMoney(held.reduce((sum, p) => sum + (Number(p.row.cautionAmount) || 0), 0));
    const minNights = multi ? minNightsOf(input, rows) : null;

    const checked = placementRules.check({
      party, properties: rows, extraBeds, mode,
    });
    const detail = {
      plugin: PLUGIN_ID,
      mode,
      lines: [...propertyLines, ...bedLines],
      subtotal,
      customPrice: negotiated,
      accommodationTotal: negotiated === null ? discountedSubtotal(subtotal, input, undiscounted) : roundMoney(negotiated),
      touristTax: { total: taxTotal, perProperty },
      info,
      display: displayFor(mode, rows.map((row) => row.name)),
      placement: checked.placement,
      refusals: checked.refusals,
      optionGroups,
      fee: fee ? { optionId: fee.id, perNight: fee.perNight, amount: roundMoney(fee.perNight * nightCount) } : null,
      cautionAmount,
      minNights,
    };
    // `pinned` (cents per priced property, or null) is the platform's pinned rent shared over the properties: the part's price and its nights follow it (rule 15).
    const partsOf = (rows, pinned = null) => priced.map((p, index) => ({
      propertyId: p.row.propertyId,
      occupied: p.row.occupied,
      adults: p.row.adults,
      children: p.row.children,
      babies: p.row.babies,
      babyBeds: p.row.babyBeds,
      price: fromCentsStrict(pinned ? pinned[index] : p.amount),
      touristTax: (rows.find((r) => r.propertyId === p.row.propertyId) || { share: 0 }).share,
      // Rule 14 — what the operator typed (null = the suggestion), kept lowered to the inventory.
      doubleBeds: p.row.occupied && Number.isFinite(p.row.typedDoubleBeds) ? bedsOf(p.row).doubleBeds : null,
      singleBeds: p.row.occupied && Number.isFinite(p.row.typedSingleBeds) ? bedsOf(p.row).singleBeds : null,
      extraGuestSurchargeOffered: Boolean(p.row.surchargeOffered),
      tariffSnapshot: p.quote.tariffSnapshot,
      nights: pinnedNightsOf(p, pinned && pinned[index]),
    }));
    const savedOf = (rows, pinned = null) => ({
      parts: partsOf(rows, pinned), extraBeds, mode, byHand: Boolean(composition.body ? composition.body.byHand : composition.stored && composition.stored.byHand),
    });
    savedDetail.set(detail, savedOf(perProperty));
    // Composed-stay-solo-parity rule 4 — what the core's TOURIST TAX step asks once it knows the nights' part of the stay discount (`nightsShareCents`, of the composed nights
    // without the surcharge of the properties): spread over EVERY priced property pro rata of its nights (a blocked property's and an extra bed's share owes no tax and is dropped; under a negotiated price each weighs its share of it), each percentage-mode one re-quoted on its lowered base. A fresh composition
    // answers, registered like the first, so the saved parts and the card carry the lowered figures; null when the discount takes nothing off a property's base.
    // Pricing-r3-2 — a frozen tax keeps its total (`frozenTotal`, euros): the rows and the saved parts are scaled to it, largest remainder to the cent, so rows = parts = total.
    // Rule 16 — `pin.taxBase` (euros) is the accommodation the platform paid: each property's tax is computed on its share of it, in proportion to its tariff price.
    const taxAfterStayDiscount = (nightsShareCents, frozenTotal = null, pin = null) => {
      const share = Math.round(Number(nightsShareCents) || 0);
      const frozen = frozenTotal !== null && frozenTotal !== undefined && Number.isFinite(Number(frozenTotal));
      const pinnedShares = pin && pin.taxBase != null ? pinSharesOf(pin.taxBase) : null;
      if (!(priced.length > 0) || (!(share > 0) && !frozen && !pinnedShares)) return null;
      // Pricing-r3-1 — every priced part weighs in; under a negotiated price each one weighs its share of it (what its own fiche takes the discount on).
      const weights = pinnedShares ? [...pinnedShares, ...bedCents] : (shares || [...priced.map((p) => p.baseCents), ...bedCents]);
      const allocated = share > 0 ? negotiatedShares(weights, fromCentsStrict(share)) : null;
      let rows = taxRowsOf(allocated ? allocated.slice(0, priced.length) : null, pinnedShares);
      if (frozen) {
        // The plugin's own proration (the one the negotiated price uses): the SDK contract exposes no core allocator.
        const scaled = negotiatedShares(rows.map((row) => toCents(row.share)), frozenTotal);
        if (scaled.some((cents) => cents > 0)) rows = rows.map((row, i) => ({ ...row, share: fromCentsStrict(scaled[i]), amount: fromCentsStrict(scaled[i]) }));
      }
      const lowered = { total: totalOf(rows), perProperty: rows };
      const next = { ...detail, touristTax: lowered };
      savedDetail.set(next, savedOf(rows));
      return { ...lowered, composition: next };
    };
    // Rule 15 — the composition once the platform's pinned rent (euros) is known: each property line is its share of it, the extra-guest rows are the guests added since the
    // statement (`paidGuests`), the stored parts and their nights follow, and Σ of the shares is the rent to the cent. `taxed` is the tax answer already computed (rows kept).
    const withPinnedRent = (rent, taxed = null, paidGuests = null) => {
      const rentShares = pinSharesOf(rent);
      const added = paidGuests == null ? null : addedGuests(paidGuests);
      const base = taxed ? taxed.composition : detail;
      const lines = [
        ...propertyLines.filter((line) => line.kind === 'property').map((line) => ({ ...line, amount: fromCentsStrict(rentShares[priced.findIndex((p) => p.row.propertyId === line.propertyId)]) })),
        ...bedLines,
        ...(added ? added.perProperty.filter((row) => row.original > 0).map((row) => ({
          kind: 'extraGuests',
          key: `extra-guests-${row.propertyId}`,
          propertyId: row.propertyId,
          propertyName: row.propertyName,
          label: `Voyageurs ajoutés — ${row.propertyName}`,
          detail: `${peopleWord(row.count, 'personne ajoutée', 'personnes ajoutées')} depuis la réservation`,
          count: row.count,
          nights: nightCount,
          amount: row.original,
          offered: row.offered,
        })) : []),
      ];
      const billed = fromCentsStrict(lines.reduce((sum, line) => sum + (line.offered ? 0 : toCents(line.amount)), 0));
      const next = {
        ...base, lines, subtotal: billed, customPrice: null, accommodationTotal: billed,
      };
      const rows = taxed ? taxed.perProperty : perProperty;
      savedDetail.set(next, savedOf(rows, rentShares));
      return {
        total: taxed ? taxed.total : taxTotal, perProperty: rows, composition: next,
      };
    };
    // Rules 8, 8bis (amended by composed-stay-solo-parity rules 10-12) — the event's clock: its default times are the latest default check-in and the earliest default
    // check-out of the included properties, so the defaults bill nothing; the early arrival and the late departure are read property by property by the core (`parts`).
    const known = model.establishmentProperties();
    const included = held.map((p) => known.find((property) => property.id === p.row.propertyId)).filter(Boolean);
    const times = defaultTimesOf(included.length ? included : known);
    const lead = priced.find((p) => p.row.occupied) || priced[0];
    return {
      stayClock: { defaultCheckIn: times.checkInTime, defaultCheckOut: times.checkOutTime },
      undiscountedNights: undiscounted,
      taxAfterStayDiscount,
      withPinnedRent,
      addedGuests,
      paidPartyTax,
      leadNightlyBreakdown: lead.quote.nightlyBreakdown.map((n) => ({ date: n.date, price: Number(n.price || 0) })),
      nightly: nightly.map((night) => ({
        date: night.date, price: fromCentsStrict(night.cents), seasonLabel: night.seasonLabel, pricingMode: night.pricingMode,
      })),
      touristTax: { total: taxTotal, perProperty },
      schedule: schedule(),
      parts: partsOf(perProperty),
      extraBeds,
      optionProperties,
      mandatoryOptionIds: fee ? [fee.id] : [],
      // The cleaning and the bed linen of each included property are the server's too (a stored fiche keeps only the lines it holds).
      mandatoryPerProperty: true,
      ...(minNights ? { minNights } : {}),
      composition: detail,
    };
  }

  return {
    compose, compositionOf, rowsOf, extraBedsOf, modeOf, cotPriceOf, cotsFreeFor,
  };
}
module.exports = {
  createComposer, negotiatedShares, defaultTimesOf, detailOf, displayFor, PLUGIN_ID, DISPLAY,
};
