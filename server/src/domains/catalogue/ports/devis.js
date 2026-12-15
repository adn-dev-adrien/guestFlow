/**
 * Devis — what a property save asks of the devis, owned by the devis domain (above the catalogue): the open devis follow a changed
 * « Solde dû … jours avant » (specs/payments/deposit-blocks-the-dates.md rule 20). `db/bootstrap.js` (a composition root) wires it.
 *
 *   restoreSinglePayments(db, { propertyId })   `devis/models/devisModel.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

module.exports = {
  wire,
  restoreSinglePayments: (db, filter) => {
    if (!impl) throw new Error('CATALOGUE_DEVIS_PORT_UNWIRED: db/bootstrap.js wires it');
    return impl.restoreSinglePayments(db, filter);
  },
};
