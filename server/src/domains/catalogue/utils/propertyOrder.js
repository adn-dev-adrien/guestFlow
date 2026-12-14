// Display order of the logements (specs/settings/property-display-order.md): one rank per property,
// `properties.sortOrder`, set on the « Logements » page. Every read that lists properties for display
// ends with PROPERTY_ORDER_SQL so they all agree.

const propertyOrderModel = require('../models/propertyOrderModel');

const PROPERTY_ORDER_SQL = 'ORDER BY sortOrder, name COLLATE NOCASE, id';

const ORDER_CHANGED = 'La liste des logements a changé, rechargez la page.';

// The ids must name every known property exactly once. Returns { ids } (numbers) or { error, status }.
function validateOrder(ids, knownIds) {
  if (!Array.isArray(ids)) return { error: ORDER_CHANGED, status: 400 };
  const wanted = ids.map((id) => ((typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id))) ? Number(id) : NaN));
  const known = new Set(knownIds.map(Number));
  const seen = new Set();
  for (const id of wanted) {
    if (!Number.isInteger(id) || !known.has(id) || seen.has(id)) return { error: ORDER_CHANGED, status: 400 };
    seen.add(id);
  }
  if (seen.size !== known.size) return { error: ORDER_CHANGED, status: 400 };
  return { ids: wanted };
}

// Seeds the ranks from the alphabetical order the lists had before the column existed.
const seedFromAlphabeticalOrder = propertyOrderModel.seedFromAlphabeticalOrder;

// Rule 6 — the whole order, written 0..n-1 in one transaction. Lives here, not in propertiesModel, so the plugin SDK's
// view of the model does not grow.
function saveOrder(db, ids) {
  const checked = validateOrder(ids, propertyOrderModel.listIds(db));
  if (checked.error) return checked;
  propertyOrderModel.writeRanks(db, checked.ids);
  return { data: { properties: propertyOrderModel.listOrdered(db, PROPERTY_ORDER_SQL) } };
}

module.exports = { saveOrder, PROPERTY_ORDER_SQL, ORDER_CHANGED, validateOrder, seedFromAlphabeticalOrder };
