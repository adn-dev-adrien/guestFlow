/**
 * Devis — what the installment deposit of a devis reads of it, owned by the devis domain (above pricing): the live devis and its
 * recomputed quote. `db/bootstrap.js` (a composition root) wires the functions.
 *
 *   findById(id) / recomputeQuote(id)   `devis/models/devisModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('PRICING_DEVIS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  findById: (id) => wired().findById(id),
  recomputeQuote: (id) => wired().recomputeQuote(id),
};
