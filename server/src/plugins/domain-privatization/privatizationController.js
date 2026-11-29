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
  db, model, composer, extraBedPrice,
}) {
  const compositionOf = (body) => ({
    plugin: PLUGIN_ID,
    properties: Array.isArray(body.properties) ? body.properties : [],
    extraBeds: Array.isArray(body.extraBeds) ? body.extraBeds : [],
  });

  // A devis holds its prices through its `validUntil` day included; a devis nobody dated holds none.
  const validToday = (validUntil) => Boolean(validUntil) && String(validUntil).slice(0, 10) >= db.prepare("SELECT date('now', 'localtime') AS today").get().today;

  // Rule 17 — a saved fiche whose prices still hold (a devis within its validity on the same dates, or a reservation, unless the operator refreshes)
  // is quoted on its stored nights: the quote the card reads must match the one the save would store.
  function storedFiche(body) {
    if (!model.isPrivatization(body.bookingId)) return { stored: null, lockedNights: [] };
    const stored = db.prepare('SELECT id, kind, startDate, endDate, validUntil FROM reservations WHERE id = ?').get(Number(body.bookingId)) || null;
    if (!stored) return { stored: null, lockedNights: [] };
    // Rule 17bis — what the save does: a reservation keeps the nights it already had whatever the dates (the engine prices the new ones fresh); a devis keeps
    // its prices on the same dates only. The lead property plays no part in either.
    const sameDates = stored.startDate === body.startDate && stored.endDate === body.endDate;
    const holds = !body.refreshPricingToCurrent
      && (stored.kind === 'devis' ? sameDates && validToday(stored.validUntil) : true);
    return {
      stored,
      lockedNights: holds ? db.prepare('SELECT date, seasonLabel, pricingMode, price FROM reservation_nights WHERE reservationId = ? ORDER BY date').all(stored.id) : [],
    };
  }

  // POST /api/privatizations/quote — the fiche's body, unsaved → what the card prints and the counter reads.
  function quote(req, res) {
    const body = req.body || {};
    const { stored, lockedNights } = storedFiche(body);
    const refusal = stayDatesRefusal(body.startDate, body.endDate, { stored });
    if (refusal) return res.status(400).json(stayDatesRefusalBody(refusal));
    const kind = body.kind === 'reservation' ? 'reservation' : 'devis';
    // Rule 16ter — a devis stores only a « Remise % » on the nights (`devisModel` keeps no target nor amount), so its quote reads the same.
    const reservationDiscount = kind === 'reservation';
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
        discountTarget: reservationDiscount ? body.discountTarget : undefined,
        discountFixedAmount: reservationDiscount ? sdk.coreModule('pricing').fixedDiscountEuros(body.discountAmountCents) : null,
        bookingId: body.bookingId || null,
        lockedNightlyBreakdown: lockedNights,
        kind,
        stayComposition: compositionOf(body.stayComposition || {}),
      },
    });
    if (!composed || !composed.composition) return invalid(res, 'Aucune nuit à tarifer sur ces dates.', 'NO_NIGHTS');
    const detail = composed.composition;
    const composition = composer.compositionOf({ stayComposition: compositionOf(body.stayComposition || {}), bookingId: body.bookingId || null });
    const { rows } = composer.rowsOf(composition);
    const view = placementView.describe({
      party: placementRules.partyOf(body), rows, extraBeds: composer.extraBedsOf(composition, rows), extraBedPrice: extraBedPrice(),
    });
    return res.json({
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
      refusals: detail.refusals,
    });
  }

  // POST /api/privatizations/placement — `{ adults, children, babies, properties: [{ propertyId, occupied?, adults?, children?, babies? }], extraBeds,
  // occupiedFixed?, override?: { propertyId, people } }` → the placement the server proposes (rules 4, 5). Unless the operator fixed the occupied set
  // (`occupiedFixed`), the server chooses it: the fewest properties that sleep the party. A property the body leaves out is occupied when the set is fixed;
  // the numbers already on the rows stay unless the party changed; `override` pins one property's people (« Ajuster ») and places the rest around it.
  function placement(req, res) {
    const body = req.body || {};
    const given = new Map((Array.isArray(body.properties) ? body.properties : []).map((r) => [Number(r.propertyId), r]));
    const extraBeds = (Array.isArray(body.extraBeds) ? body.extraBeds : []).map((bed) => ({
      ...bed, adults: placementRules.count(bed.adults), children: placementRules.count(bed.children), beds: placementRules.count(bed.beds),
    }));
    const properties = model.establishmentProperties().map((property) => {
      const row = given.get(property.id) || {};
      return {
        propertyId: property.id,
        name: property.name,
        maxGuests: property.maxGuests,
        maxBabies: property.maxBabies,
        occupied: row.occupied === undefined ? true : Boolean(row.occupied),
        adults: row.adults,
        children: row.children,
        babies: row.babies,
      };
    });
    const party = placementRules.partyOf(body);
    const override = body.override && Number.isFinite(Number(body.override.propertyId))
      ? { propertyId: Number(body.override.propertyId), people: body.override.people } : null;
    const placed = placementRules.propose({
      party, properties, extraBeds, auto: !body.occupiedFixed, override,
    });
    const rows = properties.map((property, index) => ({
      ...placed[index], name: property.name, maxGuests: property.maxGuests, maxBabies: property.maxBabies,
    }));
    const checked = placementRules.check({ party, properties: rows, extraBeds });
    const beds = extraBeds.map((bed) => ({ ...bed, propertyName: (rows.find((r) => r.propertyId === Number(bed.propertyId)) || {}).name || '' }));
    const view = placementView.describe({ party, rows, extraBeds: beds, extraBedPrice: extraBedPrice() });
    return res.json({
      placed: rows, placement: checked.placement, ...view, refusals: checked.refusals,
    });
  }

  return { quote, placement };
}

module.exports = { createController };
