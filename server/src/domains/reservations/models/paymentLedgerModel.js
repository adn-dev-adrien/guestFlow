/**
 * SQL moved out of server/src/domains/reservations/ports/paymentLedger.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_allocations'").get();
}

function listPaymentAllocationsByDocumentRef(db, pa0) {
  return require('../ports/payments').listPaymentAllocationsByDocumentRef(db, pa0);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  listPaymentAllocationsByDocumentRef,
};
