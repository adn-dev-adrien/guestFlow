// The display order of the logements (specs/settings/property-display-order.md): every read that lists properties for display
// ends with this clause so they all agree. Owned by the catalogue's property order; shared because the terms read it too.
const PROPERTY_ORDER_SQL = 'ORDER BY sortOrder, name COLLATE NOCASE, id';

module.exports = { PROPERTY_ORDER_SQL };
