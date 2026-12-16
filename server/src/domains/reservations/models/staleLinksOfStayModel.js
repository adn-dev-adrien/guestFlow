/**
 * SQL moved out of server/src/domains/reservations/utils/staleLinksOfStay.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get();
}

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function listPaymentLinksByReservationIdAndStatus(db, id) {
  return require('../ports/payments').listOpenDepositLinksOfStay(db, id);
}

function listOpenInstallmentDepositLinks(db, id) {
  return require('../ports/payments').listOpenInstallmentDepositLinks(db, id);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  findReservationsById,
  listPaymentLinksByReservationIdAndStatus,
  listOpenInstallmentDepositLinks,
};
