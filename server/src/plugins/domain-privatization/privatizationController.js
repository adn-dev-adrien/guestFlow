/**
 * The two reads the fiche asks while it is edited (specs/reservations/domain-privatization.md §4.3): the live quote of an unsaved privatization
 * and the server's proposal of a placement. Neither writes anything.
 */

const sdk = require('../sdk');
const placementRules = require('./placement');
const { PLUGIN_ID } = require('./pricing');

const { stayDatesRefusal, stayDatesRefusalBody } = sdk.coreModule('stayDates');

const invalid = (res, error, code) => res.status(400).json({ error, code });

function createController({ db, model, composer }) {
  const compositionOf = (body) => ({
    plugin: PLUGIN_ID,
    properties: Array.isArray(body.properties) ? body.properties : [],
    extraBeds: Array.isArray(body.extraBeds) ? body.extraBeds : [],
  });

  // POST /api/privatizations/quote — the fiche's body, unsaved → what the card prints and the counter reads.
  function quote(req, res) {
    const body = req.body || {};
    const refusal = stayDatesRefusal(body.startDate, body.endDate, { stored: model.isPrivatization(body.bookingId) ? body : null });
    if (refusal) return res.status(400).json(stayDatesRefusalBody(refusal));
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
        bookingId: body.bookingId || null,
        kind: body.kind === 'reservation' ? 'reservation' : 'devis',
        stayComposition: compositionOf(body.stayComposition || {}),
      },
    });
    if (!composed || !composed.composition) return invalid(res, 'Aucune nuit à tarifer sur ces dates.', 'NO_NIGHTS');
    const detail = composed.composition;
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
      refusals: detail.refusals,
    });
  }

  // POST /api/privatizations/placement — `{ adults, children, babies, properties: [{ propertyId, occupied?, adults?, children?, babies? }], extraBeds }`
  // → the placement the server proposes (rule 5). A property the body leaves out is added, occupied; the numbers already there stay unless the party changed.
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
    const placed = placementRules.propose({ party, properties, extraBeds });
    const rows = properties.map((property, index) => ({
      ...placed[index], name: property.name, maxGuests: property.maxGuests, maxBabies: property.maxBabies,
    }));
    const checked = placementRules.check({ party, properties: rows, extraBeds });
    return res.json({ placed: rows, placement: checked.placement, refusals: checked.refusals });
  }

  return { quote, placement };
}

module.exports = { createController };
