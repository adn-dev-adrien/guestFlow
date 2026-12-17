/**
 * SQL moved out of server/src/domains/payments/utils/publicDevisPaymentLink.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listPricingRulesByPropertyId(db, propertyId) {
  return db.prepare('SELECT * FROM read_pricing_rules WHERE propertyId = ? ORDER BY startDate').all(propertyId);
}

module.exports = {
  listPricingRulesByPropertyId,
};
