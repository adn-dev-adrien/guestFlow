/**
 * SQL moved out of server/src/domains/reservations/ports/paymentLedger.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listPaymentAllocationsByDocumentRef(db, pa0) {
  return require('../ports/payments').listPaymentAllocationsByDocumentRef(db, pa0);
}

module.exports = {
  listPaymentAllocationsByDocumentRef,
};
