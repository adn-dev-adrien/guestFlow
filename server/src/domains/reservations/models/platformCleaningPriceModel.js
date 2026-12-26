/**
 * The cleaning price a stay's platform bills at its property (specs/sas/sas-cleaning-platform-price.md rule 3):
 * the one read shared by the engine's pricing input and the arrival SAS offer. → number, or null (catalogue price).
 */
const settingsProvider = require('../ports/settingsProvider');
const { platformCleaningPrice } = require('../utils/platformCleaningPrice');

function platformCleaningPriceOf(db, propertyId, platform) {
  if (!platform) return null;
  const row = db.prepare('SELECT platformCleaningFees FROM read_properties WHERE id = ?').get(Number(propertyId));
  if (!row) return null;
  const provider = settingsProvider.create(db);
  return platformCleaningPrice({
    platform,
    platformCleaningFees: row.platformCleaningFees,
    commissionPercentOf: (name) => provider.for('platformPrice', { platform: name }).commissionRate,
  });
}

module.exports = { platformCleaningPriceOf };
