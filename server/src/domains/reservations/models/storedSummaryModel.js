/**
 * SQL moved out of server/src/domains/reservations/utils/storedSummary.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listPaymentSettlementsByReservationIdAndId(db, join, id, ...ids) {
  return db.prepare(`SELECT id, targetKind, targetKey, parts FROM payment_settlements WHERE reservationId = ? AND id IN (${join})`).all(id, ...ids);
}

function findReservationInstallmentsByIdAndReservationId(db, id2, id) {
  return db.prepare('SELECT paidSplit FROM reservation_installments WHERE id = ? AND reservationId = ?').get(id2, id);
}

module.exports = {
  listPaymentSettlementsByReservationIdAndId,
  findReservationInstallmentsByIdAndReservationId,
};
