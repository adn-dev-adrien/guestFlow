/**
 * specs/reservations/domain-privatization.md rule 22 — a stay a plugin composed over several properties is drawn by the planning
 * once per occupied property: an arrival / departure card with the people placed there (and that property's extra beds), and one
 * « Bloqué — privatisation <client> » row per property that is only closed. What the stay is made of comes from the composer's
 * `displayOf` entry (`properties: [{ propertyId, occupied, adults, children, babies, extraBeds: [{ adults, children }] }]`);
 * a plain stay is returned as it is.
 */

const clientNameOf = (stay) => `${stay.firstName || ''} ${stay.lastName || ''}`.trim();

function cardOf(stay, part, nameOf, first) {
  const beds = part.extraBeds || [];
  return {
    ...stay,
    propertyId: part.propertyId,
    propertyName: nameOf(part.propertyId),
    adults: part.adults + beds.reduce((sum, b) => sum + b.adults, 0),
    children: part.children + beds.reduce((sum, b) => sum + b.children, 0),
    teens: 0,
    babies: part.babies,
    cardKey: `${stay.id}-${part.propertyId}`,
    // The stay's options, resources and complements are the stay's, not each property's: printed once.
    ...(first ? {} : { options: [], resources: [], complementAmount: 0, endOfStayComplementAmount: 0 }),
  };
}

/** → `{ cards, blocked }`: the stays as cards (one per occupied property of a composed one) and the « Bloqué » rows of their closed-only properties. */
function expandComposedStays(stays, { displayOf, nameOf }) {
  const list = stays || [];
  const entries = displayOf(list.map((s) => s.id));
  const cards = [];
  const blocked = [];
  list.forEach((stay) => {
    const entry = entries.get(Number(stay.id));
    const occupied = entry ? entry.properties.filter((p) => p.occupied) : [];
    if (occupied.length === 0) { cards.push(stay); return; }
    occupied.forEach((part, index) => cards.push(cardOf(stay, part, nameOf, index === 0)));
    entry.properties.filter((p) => !p.occupied).forEach((part) => blocked.push({
      key: `${stay.id}-${part.propertyId}`,
      reservationId: stay.id,
      propertyId: part.propertyId,
      propertyName: nameOf(part.propertyId),
      startDate: stay.startDate,
      endDate: stay.endDate,
      label: `Bloqué — privatisation ${clientNameOf(stay)}`.trim(),
    }));
  });
  return { cards, blocked };
}

module.exports = { expandComposedStays };
