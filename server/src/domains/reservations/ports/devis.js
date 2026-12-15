/**
 * Devis — what the reservations read of the quotes (above them): whether « Transformer en devis » is locked for a stay.
 * `db/bootstrap.js` (a composition root) wires it.
 *
 *   convertToDevisLockedReason(reservationId)   `devis/models/devisModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

function wired() {
  if (!impl) throw new Error('RESERVATIONS_DEVIS_PORT_UNWIRED: db/bootstrap.js wires it');
  return impl;
}

module.exports = {
  wire,
  convertToDevisLockedReason: (reservationId) => wired().convertToDevisLockedReason(reservationId),
};
