/**
 * The composer of a privatization (specs/reservations/domain-privatization.md rules 13-18): the price of the whole domain, built from the normal
 * engine's price of each property, the extra beds, and the tourist tax of each occupied property. It asks the core engine for each property
 * (`stayCompositionPart`, so it is never asked to compose again) and answers the composed stay the core's pipeline prices the fiche from.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');

const PLUGIN_ID = 'domain-privatization';
const DISPLAY = Object.freeze({ propertyLabel: 'Domaine entier', stayName: 'le domaine', stayNameEn: 'the estate', documentTitle: 'Privatisation du domaine', documentTitleEn: 'Estate privatization', propertyLabelEn: 'Entire estate' });

const { roundMoney, toCents, fromCentsStrict } = sdk.coreModule('money');
const { allocateDiscount } = sdk.coreModule('pricing');
const { formatEuros } = sdk.coreModule('reservationLedger');

const hasNegotiatedPrice = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const nightsWord = (n) => `${n} nuit${n > 1 ? 's' : ''}`;
const wholeNumber = (value) => Math.max(0, Math.floor(Number(value) || 0));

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
function infoOf(name, quote) {
  const info = [];
  if (quote.minNightsBreached) info.push(`${name} : ${nightsWord(quote.requiredMinNights)} minimum`);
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

// « 2 nuits · saison moyenne · dont 90,00 € pers. sup. » — the line of a property, ready to print.
function propertyDetail(nights, count, surcharge) {
  const seasons = [...new Set(nights.map((n) => n.seasonLabel).filter(Boolean))];
  const parts = [nightsWord(count)];
  if (seasons.length) parts.push(`saison ${seasons.join(', ')}`);
  if (surcharge > 0) parts.push(`dont ${formatEuros(surcharge)} pers. sup.`);
  return parts.join(' · ');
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
function discountedSubtotal(subtotal, input) {
  const target = ['extras', 'all'].includes(input.discountTarget) ? input.discountTarget : 'nights';
  const amount = input.discountFixedAmount === undefined || input.discountFixedAmount === null || input.discountFixedAmount === '' ? null : Number(input.discountFixedAmount);
  return allocateDiscount({
    discount: { percent: input.discountPercent, amount: Number.isFinite(amount) ? amount : null, target },
    accommodation: subtotal,
    lines: [],
  }).accommodation;
}

// Rule 8 — one arrival and one departure for the event: the earliest default check-in and the latest default check-out of the domain.
function defaultTimesOf(properties) {
  const ins = properties.map((p) => p.defaultCheckIn).sort();
  const outs = properties.map((p) => p.defaultCheckOut).sort();
  return { checkInTime: ins[0] || '15:00', checkOutTime: outs[outs.length - 1] || '10:00' };
}

const EMPTY = Object.freeze({ nightly: [], touristTax: { total: 0, perProperty: [] }, composition: null });

function createComposer({ db, model, schedule }) {
  const { calculateReservationQuote } = sdk.coreModule('pricing');

  // The composition the engine input asks for: the one the fiche body carries (the plugin's), and the saved one.
  function compositionOf(input) {
    const body = input.stayComposition && input.stayComposition.plugin === PLUGIN_ID ? input.stayComposition : null;
    const stored = input.bookingId ? model.stored(input.bookingId) : null;
    return body || stored ? { body, stored } : null;
  }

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
      discountPercent: input.discountPercent,
      discountTarget: input.discountTarget,
      stayCompositionPart: true,
      ...extra,
    };
  }

  // The rows the fiche is composed of: every property of the establishment, the largest first, ties by name (rule 28). On a new fiche a property the body leaves out is
  // closed without being occupied; on a saved one it is a property added after the booking, not part of it (edge case).
  function rowsOf(composition) {
    const given = new Map((composition.body ? composition.body.properties || [] : composition.stored.properties)
      .map((r) => [Number(r.propertyId), r]));
    const savedIds = composition.stored ? new Set(composition.stored.properties.map((r) => r.propertyId)) : null;
    const info = [];
    const rows = [];
    model.establishmentProperties().forEach((property) => {
      if (savedIds && !savedIds.has(property.id)) {
        info.push(`${property.name} : ajouté après la réservation, non inclus`);
        return;
      }
      const row = given.get(property.id) || {};
      const occupied = row.occupied === undefined ? !composition.body : Boolean(row.occupied);
      rows.push({
        propertyId: property.id,
        name: property.name,
        maxGuests: property.maxGuests,
        maxBabies: property.maxBabies,
        occupied,
        adults: occupied ? wholeNumber(row.adults) : 0,
        children: occupied ? wholeNumber(row.children) : 0,
        babies: occupied ? wholeNumber(row.babies) : 0,
      });
    });
    return { rows, info };
  }

  function extraBedsOf(composition, rows) {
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

  function compose({ input }) {
    const composition = compositionOf(input);
    if (!composition) return null;
    const { rows, info } = rowsOf(composition);
    const extraBeds = extraBedsOf(composition, rows);
    const party = { adults: wholeNumber(input.adults), children: wholeNumber(input.children), babies: wholeNumber(input.babies) };
    const negotiated = hasNegotiatedPrice(input.customPrice) ? Number(input.customPrice) : null;

    // Rule 13 — each property priced for its maxGuests, whatever the number placed there; occupied or blocked only.
    const priced = [];
    for (const row of rows) {
      const quote = calculateReservationQuote(partInput(input, row, { adults: row.maxGuests, children: 0, babies: 0 }, lockOf(input, composition, row.propertyId)));
      if (quote && !quote.error) {
        if (!(quote.nights > 0)) return EMPTY;
        const nights = nightsWithSurcharge(quote.nightlyBreakdown, quote.extraGuestSurcharge || 0);
        priced.push({
          row, quote, nights, amount: nights.reduce((sum, n) => sum + n.cents, 0),
        });
        info.push(...infoOf(row.name, quote));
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

    const propertyLines = priced.map((p) => ({
      kind: 'property',
      key: `property-${p.row.propertyId}`,
      propertyId: p.row.propertyId,
      label: p.row.name,
      detail: propertyDetail(p.nights, nightCount, roundMoney(p.quote.extraGuestSurcharge || 0)),
      tag: p.row.occupied ? 'Occupé' : 'Bloqué seulement',
      nights: nightCount,
      amount: fromCentsStrict(p.amount),
      occupied: p.row.occupied,
      status: p.row.occupied ? 'Occupé' : 'Bloqué seulement',
    }));
    const subtotal = fromCentsStrict([...propertyLines, ...bedLines].reduce((sum, line) => sum + toCents(line.amount), 0));

    // Rules 16bis, 18 — the tax of each occupied property, on the people placed there, with its own mode and rate.
    // The extra beds weigh in the proration on their own price and owe no tax: their part of the negotiated price is not a property's base.
    const bedCents = bedLines.map((line) => toCents(line.amount));
    const shares = negotiated === null ? null : negotiatedShares([...priced.map((p) => p.amount), ...bedCents], negotiated);
    const perProperty = [];
    priced.forEach((p, index) => {
      if (!p.row.occupied) return;
      // The base is what the property is billed (maxGuests, surcharge included, discount applied), never the price of the party placed in it.
      const base = shares ? shares[index] : toCents(p.quote.finalPrice);
      const quote = calculateReservationQuote(partInput(
        input,
        p.row,
        { adults: p.row.adults, children: p.row.children, babies: p.row.babies },
        { ...lockOf(input, composition, p.row.propertyId), customPrice: fromCentsStrict(base) },
      ));
      const share = quote && !quote.error ? roundMoney(quote.touristTaxTotal || 0) : 0;
      perProperty.push({
        propertyId: p.row.propertyId,
        propertyName: p.row.name,
        adults: p.row.adults,
        children: p.row.children,
        teens: 0,
        babies: p.row.babies,
        share,
        label: `Taxe de séjour — ${p.row.name}`,
        detail: quote && !quote.error ? taxDetail(quote, share) : '',
        amount: share,
      });
    });
    const taxTotal = fromCentsStrict(perProperty.reduce((sum, row) => sum + toCents(row.share), 0));

    const checked = placementRules.check({ party, properties: rows, extraBeds });
    const detail = {
      plugin: PLUGIN_ID,
      lines: [...propertyLines, ...bedLines],
      subtotal,
      customPrice: negotiated,
      accommodationTotal: negotiated === null ? discountedSubtotal(subtotal, input) : roundMoney(negotiated),
      touristTax: { total: taxTotal, perProperty },
      info,
      display: DISPLAY,
      placement: checked.placement,
      refusals: checked.refusals,
    };
    const parts = priced.map((p) => ({
      propertyId: p.row.propertyId,
      occupied: p.row.occupied,
      adults: p.row.adults,
      children: p.row.children,
      babies: p.row.babies,
      price: fromCentsStrict(p.amount),
      touristTax: (perProperty.find((r) => r.propertyId === p.row.propertyId) || { share: 0 }).share,
      tariffSnapshot: p.quote.tariffSnapshot,
      nights: p.quote.nightlyBreakdown.map((n) => ({
        date: n.date, seasonLabel: n.seasonLabel, pricingMode: n.pricingMode, price: n.price,
      })),
    }));
    savedDetail.set(detail, { parts, extraBeds });
    // Rules 8, 8bis — the event's clock is the domain's: its default times are the earliest check-in and the latest check-out, so the defaults bill nothing; an
    // early arrival or a late departure is read against the lead property's own night (the first night, the night after the stay), like a one-property stay.
    const times = defaultTimesOf(model.establishmentProperties());
    const lead = priced.find((p) => p.row.occupied) || priced[0];
    return {
      stayClock: { defaultCheckIn: times.checkInTime, defaultCheckOut: times.checkOutTime },
      leadNightlyBreakdown: lead.quote.nightlyBreakdown.map((n) => ({ date: n.date, price: Number(n.price || 0) })),
      nightly: nightly.map((night) => ({
        date: night.date, price: fromCentsStrict(night.cents), seasonLabel: night.seasonLabel, pricingMode: night.pricingMode,
      })),
      touristTax: { total: taxTotal, perProperty },
      schedule: schedule(),
      parts,
      extraBeds,
      composition: detail,
    };
  }

  return {
    compose, compositionOf, rowsOf, extraBedsOf,
  };
}
module.exports = { createComposer, negotiatedShares, defaultTimesOf, detailOf, PLUGIN_ID, DISPLAY };
