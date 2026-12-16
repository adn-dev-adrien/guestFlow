/**
 * SQL moved out of server/src/domains/reservations/utils/storedSummary.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listPaymentSettlementsByReservationIdAndId(db, join, id, ...ids) {
  return require('../ports/payments').listPaymentSettlementsByReservationIdAndId(db, join, id, ...ids);
}

function findReservationInstallmentsByIdAndReservationId(db, id2, id) {
  return require('../ports/payments').findReservationInstallmentsByIdAndReservationId(db, id2, id);
}

module.exports = {
  listPaymentSettlementsByReservationIdAndId,
  findReservationInstallmentsByIdAndReservationId,
};
