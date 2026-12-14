/**
 * SQL moved out of server/src/domains/payments/utils/paidPaymentLinks.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get();
}

function countPaymentLinksByStatusAndPaidAt(db) {
  return db.prepare(`
    SELECT COUNT(*) AS n FROM payment_links l
     WHERE (l.status = 'paid' OR l.paidAt IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = l.reservationId)
  `).get();
}

module.exports = {
  findSqliteMasterByTypeAndName,
  countPaymentLinksByStatusAndPaidAt,
};
