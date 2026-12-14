/**
 * SQL moved out of server/src/domains/reservations/ports/paymentLedger.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_allocations'").get();
}

function listPaymentAllocationsByDocumentRef(db, pa0) {
  return db.prepare(`SELECT paymentRef, lineRef, amountCents, kind, refundId, books, at FROM payment_allocations
    WHERE documentRef = ? ORDER BY id`).all(pa0);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  listPaymentAllocationsByDocumentRef,
};
