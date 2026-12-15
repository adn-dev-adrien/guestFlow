/**
 * PaymentLinks — the one thing deleting a client or a property asks of the payment links, owned by payments (above clients): the open
 * links of the rows about to go are deactivated first, and a failure refuses the deletion. `db/bootstrap.js` (a composition root) wires it.
 *
 *   deactivateOpenLinksBeforeDelete(rowIds)   `payments/utils/paymentLinkDeactivation.js`
 */
let impl = null;

function wire(functions) {
  impl = functions;
}

module.exports = {
  wire,
  deactivateOpenLinksBeforeDelete: (rowIds) => {
    if (!impl) throw new Error('CLIENT_PAYMENT_LINKS_PORT_UNWIRED: db/bootstrap.js wires it');
    return impl.deactivateOpenLinksBeforeDelete(rowIds);
  },
};
