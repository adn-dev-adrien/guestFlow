/**
 * The composer of a privatization (specs/reservations/domain-privatization.md rules 13-18): the price of the whole domain, built from the normal
 * engine's price of each property, the extra beds, and the tourist tax of each occupied property. It asks the core engine for each property
 * (`stayCompositionPart`, so it is never asked to compose again) and answers the composed stay the core's pipeline prices the fiche from.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');

const PLUGIN_ID = 'domain-privatization';
const DISPLAY = Object.freeze({ propertyLabel: 'Domaine entier', stayName: 'le domaine', documentTitle: 'Privatisation du domaine' });

const { roundMoney, toCents, fromCentsStrict } = sdk.coreModule('money');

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
      checkInTime: input.checkInTime || null,
      checkOutTime: input.checkOutTime || null,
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

  // The rows the fiche is composed of: every property of the establishment, in name order. On a new fiche a property the body leaves out is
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
    const bedLines = extraBeds.map((bed) => {
      const people = bed.adults + bed.children;
      const perNight = toCents(bed.pricePerPersonNight) * people;
      nightly.forEach((night) => { night.cents += perNight; });
      return {
        kind: 'extraBed',
        id: bed.id,
        label: bed.label || 'Couchage d’appoint',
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
      propertyId: p.row.propertyId,
      label: p.row.name,
      nights: nightCount,
      amount: fromCentsStrict(p.amount),
      occupied: p.row.occupied,
      status: p.row.occupied ? 'Occupé' : 'Bloqué seulement',
    }));
    const subtotal = fromCentsStrict([...propertyLines, ...bedLines].reduce((sum, line) => sum + toCents(line.amount), 0));

    // Rules 16bis, 18 — the tax of each occupied property, on the people placed there, with its own mode and rate.
    const shares = negotiated === null ? null : negotiatedShares(priced.map((p) => p.amount), negotiated);
    const perProperty = [];
    priced.forEach((p, index) => {
      if (!p.row.occupied) return;
      const quote = calculateReservationQuote(partInput(
        input,
        p.row,
        { adults: p.row.adults, children: p.row.children, babies: p.row.babies },
        { ...lockOf(input, composition, p.row.propertyId), ...(shares ? { customPrice: fromCentsStrict(shares[index]) } : {}) },
      ));
      perProperty.push({
        propertyId: p.row.propertyId,
        propertyName: p.row.name,
        adults: p.row.adults,
        children: p.row.children,
        teens: 0,
        babies: p.row.babies,
        share: quote && !quote.error ? roundMoney(quote.touristTaxTotal || 0) : 0,
      });
    });
    const taxTotal = fromCentsStrict(perProperty.reduce((sum, row) => sum + toCents(row.share), 0));

    const checked = placementRules.check({ party, properties: rows, extraBeds });
    return {
      nightly: nightly.map((night) => ({
        date: night.date, price: fromCentsStrict(night.cents), seasonLabel: night.seasonLabel, pricingMode: night.pricingMode,
      })),
      touristTax: { total: taxTotal, perProperty },
      schedule: schedule(),
      // What the save stores (phase 4): each property's price, tax, frozen nights and tariff.
      parts: priced.map((p) => ({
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
      })),
      extraBeds,
      composition: {
        plugin: PLUGIN_ID,
        lines: [...propertyLines, ...bedLines],
        subtotal,
        customPrice: negotiated,
        accommodationTotal: negotiated === null ? subtotal : roundMoney(negotiated),
        touristTax: { total: taxTotal, perProperty },
        info,
        display: DISPLAY,
        placement: checked.placement,
        refusals: checked.refusals,
      },
    };
  }

  return { compose };
}

module.exports = { createComposer, negotiatedShares, PLUGIN_ID, DISPLAY };
