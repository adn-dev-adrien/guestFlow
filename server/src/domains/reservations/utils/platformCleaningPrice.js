/**
 * The cleaning option's unit price at a platform that bills a cleaning fee (specs/sas/sas-cleaning-platform-price.md rules 1, 2, 4).
 * Pure: reads the property's stored `platformCleaningFees` the way `propertiesModel.platformPrices` does (platform name trimmed, lower-cased)
 * and grosses the entry up with the commission it is handed. → the whole-euro gross, or null (catalogue price applies).
 */
const { grossFromNet } = require('../../pricing/utils/pricing/platformPrice');

function platformCleaningPrice({ platform, platformCleaningFees, commissionPercentOf }) {
  const name = String(platform || '').trim().toLowerCase();
  if (!name) return null;
  let fees;
  try { fees = JSON.parse(platformCleaningFees || '[]'); } catch { return null; }
  if (!Array.isArray(fees)) return null;
  const fee = fees.find((entry) => entry && String(entry.platform || '').trim().toLowerCase() === name);
  if (!fee || !(Number(fee.cleaningNet) > 0)) return null;
  return grossFromNet(fee.net, Number(commissionPercentOf(fee.platform)) || 0);
}

module.exports = { platformCleaningPrice };
