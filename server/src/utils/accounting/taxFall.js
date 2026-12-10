/**
 * The signed tax an entry of a stay books on the tax account when the stay's tax fell after it was collected (accounting-books-the-money-collected
 * rule 19, D-L2-12), in euros. What the stay's tax account holds once its refunds and its settled falls are counted, above the tax it declares, falls
 * on the entry: the signed amount (<= 0) it books, read from `row.taxReading` (`refundsModel.touristTaxReading`, the ONE definition of
 * utils/touristTaxFall shared with the declaration). A row with no reading owes the tax it holds.
 */

const { roundMoneyOrZero: round2 } = require('../pricing/money');

const nz = (value) => (value == null ? 0 : Number(value));

function taxFallOf(row, collected) {
  const reading = row.taxReading;
  if (!reading) return Math.min(0, round2(nz(row.touristTaxTotal) - collected));
  return Math.min(0, round2(reading.declaredTtc - collected + reading.refundedTtc + reading.fallBookedTtc));
}

module.exports = { taxFallOf };
