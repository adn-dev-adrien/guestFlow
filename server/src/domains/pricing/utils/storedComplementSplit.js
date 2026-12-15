/**
 * The split of a collected arrival complement, as `reservations.complementPaidSplit` stores it. Pure: the reading the tourist-tax
 * journal and the refunds need, below the reservations that stamp the column (`reservations/utils/complementPaidSplit.js`).
 */

const { toCents: cents } = require('../../../shared/money');

/**
 * The stored split, when it still describes the complement. An amount the operator adjusted since no longer adds up:
 * it is then not read.
 */
function readComplementPaidSplit(row) {
  if (!row || !row.complementPaidSplit) return null;
  let split;
  try { split = JSON.parse(row.complementPaidSplit); } catch { return null; }
  const keys = ['taxCents', 'accommodationCents', 'optionsCents', 'resourcesCents'];
  if (!split || !keys.every((key) => Number.isInteger(split[key]))) return null;
  if (keys.reduce((sum, key) => sum + split[key], 0) !== cents(row.complementAmount)) return null;
  return split;
}

module.exports = { readComplementPaidSplit };
