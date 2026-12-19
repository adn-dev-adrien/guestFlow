// specs/planning/planning-two-views.md rule 12 — the planning's property filter: the cards of a stay or booking of another
// property go; a card with no property (an outside booking, a session of no logement) stays.

/** The `propertyId` of a request, or null (absent, zero or not a number: no filter). */
const propertyOf = (req) => {
  const id = Number(req && req.query && req.query.propertyId);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const keepProperty = (items, propertyId) => (propertyId
  ? items.filter((item) => item.propertyId == null || Number(item.propertyId) === propertyId)
  : items);

module.exports = { propertyOf, keepProperty };
