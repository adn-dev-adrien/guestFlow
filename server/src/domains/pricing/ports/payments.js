/**
 * Payments — the frozen split of an installment, owned by the payments domain (above pricing). `db/bootstrap.js` (a composition root)
 * wires the function.
 *
 *   computeInstallmentPaidSplit(db, installmentId)   `payments/utils/installmentPaidSplit.js`
 *   the payments' reads of a stay, `payments/models/pricingPaymentReadsModel.js` (specs/tech/owner-read-views.md, rule 6):
 *   installmentPaidRows / installmentPlanOf / settlementReceipts / hasInternalTender / soldeTendersOf / settlementsOf  (each takes the database, then the stay id)
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PRICING_PAYMENTS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  computeInstallmentPaidSplit: (...args) => wired().computeInstallmentPaidSplit(...args),
  installmentPaidRows: (...args) => wired().installmentPaidRows(...args),
  installmentPlanOf: (...args) => wired().installmentPlanOf(...args),
  settlementReceipts: (...args) => wired().settlementReceipts(...args),
  hasInternalTender: (...args) => wired().hasInternalTender(...args),
  soldeTendersOf: (...args) => wired().soldeTendersOf(...args),
  settlementsOf: (...args) => wired().settlementsOf(...args),
};
