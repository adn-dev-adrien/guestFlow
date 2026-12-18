/**
 * Devis — what the e-mails call of the devis domain (above them): the quote a mail carries and the follow-up of its send.
 *
 *   findDevisById(devisId) / recomputeQuote(devisId)
 *       `devis/models/devisModel.js`: the stored quote and its priced figures
 *   generateDevisPdf(devis, settings, quote)
 *       `devis/utils/devisPdf.js`: the quote's PDF
 *   markSent(devisId, status = 'sent')
 *       `devis/models/devisModel.js` updateStatus: the quote the operator mailed is « Envoyé », its offer recorded (an accepted one keeps its status)
 *   recordOfferSnapshot(devisId) / retireLinks(devisId, links) / markOperatorSeen(reservationId)
 *       `devis/models/devisModel.js`: the offer the guest now holds, the payment links withdrawn, the operator having seen the quote
 * `db/bootstrap.js` (a composition root) wires it, lazily: nothing of the domain above is loaded until a function is called, and an
 * unwired port throws `EMAILS_DEVIS_PORT_UNWIRED`. Each function is a thin delegation with the arguments and the return value of the function it names.
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('EMAILS_DEVIS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  findDevisById: (...args) => wired().findDevisById(...args),
  recomputeQuote: (...args) => wired().recomputeQuote(...args),
  generateDevisPdf: (...args) => wired().generateDevisPdf(...args),
  recordOfferSnapshot: (...args) => wired().recordOfferSnapshot(...args),
  retireLinks: (...args) => wired().retireLinks(...args),
  markSent: (...args) => wired().markSent(...args),
  markOperatorSeen: (...args) => wired().markOperatorSeen(...args),
};
