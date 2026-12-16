/**
 * Finance — what the pricing reads of the refund register, owned by the finance (above the pricing): the tourist-tax journal sums the
 * refund lines. `db/bootstrap.js` (a composition root) wires it (specs/tech/owner-read-views.md, rule 6).
 *
 *   refundLinesFreeingNights(db, absorbedSql, scopeFragment, reservationId) / refundLinesTotal(db, totalFragment, reservationId)
 *       `finance/models/pricingFinanceReadsModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PRICING_FINANCE_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  refundLinesFreeingNights: (...args) => wired().refundLinesFreeingNights(...args),
  refundLinesTotal: (...args) => wired().refundLinesTotal(...args),
};
