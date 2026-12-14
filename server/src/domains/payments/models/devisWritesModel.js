/**
 * SQL moved out of server/src/domains/devis/models/devisModel.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareUpdatePaymentLinksStatus(db) {
  return db.prepare("UPDATE payment_links SET status = 'cancelled', remoteCancelPendingAt = ?, cancelReason = 'amount-changed' WHERE id = ? AND status = 'open'");
}

module.exports = {
  prepareUpdatePaymentLinksStatus,
};
