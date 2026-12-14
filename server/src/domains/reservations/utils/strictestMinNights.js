/**
 * The strictest minimum stay of a set of properties on an arrival date (specs/reservations/multi-property-stays.md rules 25, 26): the fiche's property,
 * the chosen ones in a multi stay, every property of the establishment in a privatization. A property's minimum at a date is the one of its pricing rules.
 */

const settingsProvider = require('../ports/settingsProvider');
const { minNightsAt } = require('../../pricing/utils/pricing/nights');
const strictestMinNightsModel = require('../models/strictestMinNightsModel');

/** → `{ minNights, propertyId, propertyName, seasonLabel }` of the property that asks the most (the first in the list on a tie), or null when none exists. */
function strictestMinNights(db, arrival, propertyIds) {
  const provider = settingsProvider.create(db);
  let strictest = null;
  (propertyIds || []).forEach((rawId) => {
    const propertyId = Number(rawId);
    const property = strictestMinNightsModel.findPropertiesById(db, propertyId);
    if (!property) return;
    const { minNights, seasonLabel } = minNightsAt(provider.for('nights', { propertyId }).tariff.rules, arrival);
    if (!strictest || minNights > strictest.minNights) strictest = { minNights, propertyId, propertyName: property.name, seasonLabel };
  });
  return strictest;
}

module.exports = { strictestMinNights };
