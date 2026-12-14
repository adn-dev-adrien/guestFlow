/**
 * The signed tax an entry of a stay books on the tax account when the stay's tax fell after it was collected (accounting-books-the-money-collected
 * rule 19, D-L2-12), in euros. What the stay's tax account holds once its refunds and its settled falls are counted, above the tax it declares, falls
 * on the entry: the signed amount (<= 0) it books, read from `row.taxReading` (`refundsModel.touristTaxReading`, the ONE definition of
 * utils/touristTaxFall shared with the declaration). A row with no reading owes the tax it holds.
 */

const { roundMoneyOrZero: round2 } = require('../../../../shared/money');
const { booksOfDeclared } = require('../../../pricing/utils/touristTaxFall');

const nz = (value) => (value == null ? 0 : Number(value));

// What zero-money entries settled of a RISE of the tax; a reading from an older core has only the signed total.
const riseSettledOf = (reading) => (reading.riseSettledTtc != null ? Number(reading.riseSettledTtc) : Math.max(0, -reading.fallBookedTtc));

function taxFallOf(row, collected, nominal = null) {
  const reading = row.taxReading;
  const declared = reading ? reading.declaredTtc : nz(row.touristTaxTotal);
  // Round 4 tourist-tax-e3 — a paid solde only partly on the books (`nominal` captured, `collected` on the books): the declared tax is scaled to that share.
  const booksDeclared = nominal == null ? declared : booksOfDeclared(Math.round(declared * 100), Math.round(nominal * 100), Math.round(collected * 100)) / 100;
  if (!reading) return Math.min(0, round2(booksDeclared - collected));
  return Math.min(0, round2(booksDeclared - collected + reading.refundedTtc + reading.fallBookedTtc));
}

// The tax a complement entry still has to carry beyond what the stay's collected entries hold, net of the rise a zero-money entry settled already (round 4
// tourist-tax-e1): the rise is booked once, there or here.
function riseNetOfSettled(row, rest) {
  const settled = row.taxReading ? riseSettledOf(row.taxReading) : 0;
  return round2(Math.max(0, rest - settled));
}

module.exports = { taxFallOf, riseNetOfSettled, riseSettledOf };
