/**
 * Payments — the frozen split of an installment, owned by the payments domain (above pricing). `db/bootstrap.js` (a composition root)
 * wires the function.
 *
 *   computeInstallmentPaidSplit(db, installmentId)   `payments/utils/installmentPaidSplit.js`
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
};
