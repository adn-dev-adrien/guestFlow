/**
 * SQL moved out of server/src/domains/reservations/utils/staleLinksOfStay.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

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
  findReservationsById,
  listPaymentLinksByReservationIdAndStatus,
  listOpenInstallmentDepositLinks,
};
