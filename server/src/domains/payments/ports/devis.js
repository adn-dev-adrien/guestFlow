/**
 * Devis — what the payments call of the devis domain (above them): the quotes a payment confirms into stays.
 *
 *   convertToReservation(devisId, options)
 *       `devis/models/devisModel.js`
 *   recomputeQuote(devisId) / settleGonePromo(devisId)
 *       `devis/models/devisModel.js`
 *   recordConfirmedByLink(db, args) / confirmDevisPayment(db, args) / devisClientName(db, devisId)
 *       `devis/utils/devisPaymentConfirmation.js`
 *   upsertDevisTransferIn(db, entry)
 *       `devis/models/devisPaymentEventsModel.js`, on the given database
 *   fullPaymentCents(deps, devisId, row) / fullPaymentComponents(deps, devisId, row)
 *       devis/utils/devisQuote.js (`deps` is `{ database, calc }`; the quote model is supplied by the composition root)
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `PAYMENTS_DEVIS_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names;
 * a model a function needs is supplied by the composition root, never by the caller.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PAYMENTS_DEVIS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  convertToReservation: (...args) => wired().convertToReservation(...args),
  recomputeQuote: (...args) => wired().recomputeQuote(...args),
  settleGonePromo: (...args) => wired().settleGonePromo(...args),
  recordConfirmedByLink: (...args) => wired().recordConfirmedByLink(...args),
  confirmDevisPayment: (...args) => wired().confirmDevisPayment(...args),
  devisClientName: (...args) => wired().devisClientName(...args),
  upsertDevisTransferIn: (...args) => wired().upsertDevisTransferIn(...args),
  fullPaymentCents: (...args) => wired().fullPaymentCents(...args),
  fullPaymentComponents: (...args) => wired().fullPaymentComponents(...args),
};
