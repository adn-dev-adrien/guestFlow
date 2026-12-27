/**
 * The two reads the fiche asks while it is edited (specs/reservations/domain-privatization.md §4.3): the live quote of an unsaved privatization
 * and the server's proposal of a placement. Neither writes anything.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');
const placementView = require('./placementView');
const { PLUGIN_ID } = require('./pricing');

const { stayDatesRefusal, stayDatesRefusalBody } = sdk.coreModule('stayDates');

const invalid = (res, error, code) => res.status(400).json({ error, code });

function createController({
  db, model, composer, extraBedPrice, availabilityPreview,
}) {
  const compositionOf = (body) => ({
    plugin: PLUGIN_ID,
    mode: body.mode === 'multi' ? 'multi' : 'privatization',
    byHand: Boolean(body.byHand),
    properties: Array.isArray(body.properties) ? body.properties : [],
    extraBeds: Array.isArray(body.extraBeds) ? body.extraBeds : [],
  });

  // A devis holds its prices through its `validUntil` day included; a devis nobody dated holds none.
  const validToday = (validUntil) => Boolean(validUntil) && String(validUntil).slice(0, 10) >= db.prepare("SELECT date('now', 'localtime') AS today").get().today;

  // Rule 17 — a saved fiche whose prices still hold (a devis within its validity on the same dates, or a reservation, unless the operator refreshes)
  // is quoted on its stored nights: the quote the card reads must match the one the save would store.
  function storedFiche(body) {
    if (!model.isPrivatization(body.bookingId)) return { stored: null, lockedNights: [] };
    const stored = db.prepare('SELECT id, kind, startDate, endDate, validUntil FROM read_reservations WHERE id = ?').get(Number(body.bookingId)) || null;
    if (!stored) return { stored: null, lockedNights: [] };
    // Rule 17bis — what the save does: a reservation keeps the nights it already had whatever the dates (the engine prices the new ones fresh); a devis keeps
    // its prices on the same dates only. The lead property plays no part in either.
    const sameDates = stored.startDate === body.startDate && stored.endDate === body.endDate;
    const holds = !body.refreshPricingToCurrent
      && (stored.kind === 'devis' ? sameDates && validToday(stored.validUntil) : true);
    return {
      stored,
      lockedNights: holds ? db.prepare('SELECT date, seasonLabel, pricingMode, price FROM read_reservation_nights WHERE reservationId = ? ORDER BY date').all(stored.id) : [],
    };
  }

  // The composed stay priced by the core's own engine, as the save prices it: with the fiche's channel and the statement of the platform the body carries (grouped-platform-listings
  // rules 15, 23), so the card shows the properties' shares of the pinned rent and the tax computed on them. A devis is always direct.
  function pricedByEngine(body, rows, kind, lockedNights, extra = {}) {
    const lead = rows.find((row) => row.occupied) || rows[0];
    if (!lead) return null;
    const platform = kind === 'reservation' && body.platform ? body.platform : 'direct';
    const stored = body.bookingId ? db.prepare('SELECT platformPaidGuests FROM read_reservations WHERE id = ?').get(Number(body.bookingId)) : null;
    return sdk.coreModule('pricing').calculateReservationQuote({
      db,
      propertyId: lead.propertyId,
      startDate: body.startDate,
      endDate: body.endDate,
      checkInTime: body.checkInTime || null,
      checkOutTime: body.checkOutTime || null,
      adults: body.adults,
      children: body.children,
      teens: 0,
      babies: body.babies,
      platform,
      ...(platform === 'direct' ? {} : { platformGrossAmount: body.platformGrossAmount, platformPaidGuests: stored ? stored.platformPaidGuests : null }),
      kind,
      customPrice: body.customPrice,
      discountPercent: body.discountPercent,
      discountTarget: body.discountTarget,
      discountFixedAmount: sdk.coreModule('pricing').fixedDiscountEuros(body.discountAmountCents),
      bookingId: body.bookingId || null,
      lockedNightlyBreakdown: lockedNights,
      stayComposition: compositionOf(body.stayComposition || {}),
      ...extra,
    });
  }

  // Grouped-platform-listings rules 15-16, 23 — a platform fiche whose statement is typed: the card's lines, accommodation and tax are the engine's, not the tariff's.
  function platformDetail(body, rows, kind, lockedNights) {
    const named = String(body.platform || 'direct').trim().toLowerCase() !== 'direct';
    if (!named || kind !== 'reservation' || body.platformGrossAmount === undefined || body.platformGrossAmount === null || body.platformGrossAmount === '') return null;
    const priced = pricedByEngine(body, rows, kind, lockedNights);
    if (!priced || priced.error || !priced.composition) return null;
    const { lines, subtotal, accommodationTotal, touristTax, customPrice } = priced.composition;
    return { lines, subtotal, accommodationTotal, touristTax, customPrice };
  }

  // Composed-stay-solo-parity rule 4, devis-discount-line rule 2 — a stay discount the body carries is judged by the core's own engine (the composed stay priced as the save prices it):
  // the accommodation the card totals and the percentage tourist tax follow what the save stores. Null without a discount, or when the engine refuses it (the save then refuses too).
  function stayDiscountedDetail(body, detail, rows, kind, lockedNights) {
    const raw = body.stayDiscountValue;
    if (raw === undefined || raw === null || String(raw).trim() === '' || Number(raw) === 0) return null;
    const priced = pricedByEngine(body, rows, kind, lockedNights, { stayDiscount: { mode: body.stayDiscountMode, value: Number(raw) } });
    if (!priced || priced.error || priced.stayDiscountError || !priced.stayDiscount || !priced.composition) return null;
    const { roundMoney } = sdk.coreModule('money');
    return {
      touristTax: priced.composition.touristTax,
      accommodationTotal: roundMoney(Math.max(0, detail.accommodationTotal - Number(priced.stayDiscount.shares.accommodation || 0))),
    };
  }

  // The answer of a multi fiche that has no chosen property yet: tiles and refusals, no price.
  function emptyDetail(mode, all, body) {
    const checked = placementRules.check({
      party: placementRules.partyOf(body), properties: all, extraBeds: [], mode,
    });
    return {
      lines: [], subtotal: 0, customPrice: null, accommodationTotal: 0, touristTax: { total: 0, perProperty: [] }, info: [], placement: checked.placement, refusals: checked.refusals, optionGroups: [], fee: null, cautionAmount: 0, minNights: null,
    };
  }

  // POST /api/privatizations/quote — the fiche's body, unsaved → what the card prints and the counter reads.
  function quote(req, res) {
    const body = req.body || {};
    const { stored, lockedNights } = storedFiche(body);
    const refusal = stayDatesRefusal(body.startDate, body.endDate, { stored });
    if (refusal) return res.status(400).json(stayDatesRefusalBody(refusal));
    // A fiche on a platform is a reservation (rule 14): the preview prices it as one.
    const named = String(body.platform || 'direct').trim().toLowerCase() !== 'direct';
    const kind = body.kind === 'reservation' || (named && body.kind !== 'devis') ? 'reservation' : 'devis';
    // Rule 16ter — a devis keeps its discount's target and fixed amount like a reservation (devis-extras-parity-and-price-lock rule 19): its quote reads them all.
    const composed = composer.compose({
      input: {
        db,
        startDate: body.startDate,
        endDate: body.endDate,
        checkInTime: body.checkInTime || null,
        checkOutTime: body.checkOutTime || null,
        adults: body.adults,
        children: body.children,
        babies: body.babies,
        customPrice: body.customPrice,
        discountPercent: body.discountPercent,
        discountTarget: body.discountTarget,
        discountFixedAmount: sdk.coreModule('pricing').fixedDiscountEuros(body.discountAmountCents),
        bookingId: body.bookingId || null,
        lockedNightlyBreakdown: lockedNights,
        kind,
        stayComposition: compositionOf(body.stayComposition || {}),
      },
    });
    const composition = composer.compositionOf({ stayComposition: compositionOf(body.stayComposition || {}), bookingId: body.bookingId || null });
    const { rows, all, mode } = composer.rowsOf(composition, { startDate: body.startDate, endDate: body.endDate, excludeId: body.bookingId });
    // Multi rule 7 — a multi fiche with nothing ticked yet still answers its tiles (and « Choisir au moins un logement »), with no price.
    const nothingChosen = mode === 'multi' && rows.length === 0;
    if (!nothingChosen && (!composed || !composed.composition)) return invalid(res, 'Aucune nuit à tarifer sur ces dates.', 'NO_NIGHTS');
    const composedDetail = nothingChosen ? emptyDetail(mode, all, body) : { ...composed.composition, ...(platformDetail(body, rows, kind, lockedNights) || {}) };
    const discounted = nothingChosen ? null : stayDiscountedDetail(body, composedDetail, rows, kind, lockedNights);
    const detail = discounted ? { ...composedDetail, ...discounted } : composedDetail;
    const extraBeds = composer.extraBedsOf(composition, all);
    // Multi rule 7 — what the dates leave of each property, judged as for a one-property stay; a chosen property that is taken is refused on its tile.
    const availability = mode === 'multi' ? availabilityPreview.availabilityOf({
      startDate: body.startDate, endDate: body.endDate, checkInTime: body.checkInTime || null, checkOutTime: body.checkOutTime || null, excludeId: body.bookingId || null,
    }) : null;
    // Composed-stay-party-per-property rule 14 — the split the operator placed by hand: the body's, else the stored fiche's.
    const byHand = Boolean(composition.body ? composition.body.byHand : composition.stored && composition.stored.byHand);
    const view = placementView.describe({
      party: placementRules.partyOf(body), rows: all, extraBeds, extraBedPrice: extraBedPrice(), mode, availability, byHand,
    });
    const takenRefusals = (availability || []).filter((entry) => entry.taken && all.some((row) => row.occupied && row.propertyId === entry.propertyId))
      .map((entry) => ({
        field: `properties.${entry.propertyId}`,
        code: 'PROPERTY_TAKEN',
        message: `${(all.find((row) => row.propertyId === entry.propertyId) || {}).name} : pris par ${entry.taken.label}`,
      }));
    return res.json({
      mode,
      lines: detail.lines,
      subtotal: detail.subtotal,
      customPrice: detail.customPrice,
      accommodationTotal: detail.accommodationTotal,
      touristTax: detail.touristTax.perProperty,
      touristTaxTotal: detail.touristTax.total,
      total: sdk.coreModule('money').roundMoney(detail.accommodationTotal + detail.touristTax.total),
      info: detail.info,
      placement: detail.placement,
      ...view,
      refusals: [...detail.refusals, ...takenRefusals],
      optionGroups: detail.optionGroups,
      fee: detail.fee,
      cautionAmount: detail.cautionAmount,
      minNights: detail.minNights,
    });
  }

  // POST /api/privatizations/placement — `{ adults, children, babies, properties: [{ propertyId, occupied?, adults?, children?, babies?, doubleBeds?, singleBeds?, babyBeds? }],
  // extraBeds, resetBeds?, occupiedFixed?, byHand? }` → the placement the server proposes (rules 4, 5). Unless the operator fixed the occupied set
  // (`occupiedFixed`), the server chooses it: the fewest properties that sleep the party. A property the body leaves out is occupied when the set is fixed;
  // the numbers already on the rows stay unless the party changed. The beds typed on a row (`doubleBeds`, `singleBeds`, `babyBeds`; null = untyped) bound what the
  // property holds (composed-stay-shared-options rule 21); `resetBeds` (« Répartir automatiquement ») ignores them all.
  function placement(req, res) {
    const body = req.body || {};
    const given = new Map((Array.isArray(body.properties) ? body.properties : []).map((r) => [Number(r.propertyId), r]));
    const multi = body.mode === 'multi';
    // Multi rule 9 — no extra bed in multi.
    const extraBeds = (multi || !Array.isArray(body.extraBeds) ? [] : body.extraBeds).map((bed) => ({
      ...bed, adults: placementRules.count(bed.adults), children: placementRules.count(bed.children), beds: placementRules.count(bed.beds),
    }));
    const resetBeds = Boolean(body.resetBeds);
    // Composed-stay-party-per-property rules 7, 11 — by hand the server moves nobody; « Répartir automatiquement » (`resetBeds`) gives the placement back to it.
    const byHand = Boolean(body.byHand) && !resetBeds;
    const properties = model.establishmentProperties().map((property) => {
      const row = given.get(property.id) || {};
      return {
        propertyId: property.id,
        name: property.name,
        maxGuests: property.maxGuests,
        maxBabies: property.maxBabies,
        singleBeds: property.singleBeds,
        doubleBeds: property.doubleBeds,
        occupied: multi ? Boolean(row.occupied) : (row.occupied === undefined ? true : Boolean(row.occupied)),
        adults: row.adults,
        children: row.children,
        babies: row.babies,
        typedDoubleBeds: resetBeds ? null : row.doubleBeds,
        typedSingleBeds: resetBeds ? null : row.singleBeds,
        babyBeds: resetBeds ? null : row.babyBeds,
      };
    });
    const party = placementRules.partyOf(body);
    const placed = placementRules.propose({
      // Multi: the operator chooses the properties, the server only places the party inside them.
      party, properties, extraBeds, auto: !multi && !body.occupiedFixed, spread: multi && !byHand, byHand,
    });
    const mode = multi ? 'multi' : 'privatization';
    // Rule 32 — a typed number of cots follows the new placement (lowered, with a note, or dropped); « Répartir automatiquement » puts every property back to one per baby.
    // specs/options/baby-bed-count-independent.md rule 8 — the bound is the cots free for the stay across the properties the placement occupies.
    const cotsFree = composer.cotsFreeFor(placed.filter((row) => row.occupied).map((row) => row.propertyId), {
      startDate: body.startDate, endDate: body.endDate, excludeId: body.bookingId,
    });
    const cots = placementRules.reconcileCots(properties.map((property, index) => ({
      ...placed[index], maxBabies: property.maxBabies, babyBeds: property.babyBeds, cotsFree,
    })), { reset: resetBeds });
    const rows = properties.map((property, index) => ({
      ...placed[index], cotsFree, babyBeds: cots[index].babyBeds, babyBedsNote: cots[index].babyBedsNote || null,
      // Only a property that can show the counter needs its cot price: reading every property's catalogue is slow on a large establishment.
      cotPrice: placed[index].occupied && Number(property.maxBabies) > 0 ? composer.cotPriceOf(property.id) : 0,
      name: property.name,
      maxGuests: property.maxGuests,
      maxBabies: property.maxBabies,
      singleBeds: property.singleBeds,
      doubleBeds: property.doubleBeds,
      typedDoubleBeds: property.typedDoubleBeds,
      typedSingleBeds: property.typedSingleBeds,
    }));
    const checked = placementRules.check({
      party, properties: rows, extraBeds, mode,
    });
    const beds = extraBeds.map((bed) => ({ ...bed, propertyName: (rows.find((r) => r.propertyId === Number(bed.propertyId)) || {}).name || '' }));
    const view = placementView.describe({
      party, rows, extraBeds: beds, extraBedPrice: extraBedPrice(), mode, byHand,
    });
    // The inventory (`doubleBeds`, `singleBeds`) stays on the server: a client that sent a row back would read it as beds the operator typed.
    const answered = rows.map(({
      doubleBeds, singleBeds, typedDoubleBeds, typedSingleBeds, cotsFree: poolFree, ...row
    }) => row);
    return res.json({
      placed: answered, placement: checked.placement, ...view, refusals: checked.refusals,
    });
  }

  return { quote, placement };
}

module.exports = { createController };
