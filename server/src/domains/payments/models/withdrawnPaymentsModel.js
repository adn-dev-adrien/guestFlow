/**
 * SQL moved out of server/src/domains/payments/utils/withdrawnPayments.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findPaymentLinksByReservationId(db, join, UNSETTLED_SQL, ...args) {
  return db.prepare(`
    SELECT 1 FROM payment_links WHERE reservationId IN (${join}) AND ${UNSETTLED_SQL} LIMIT 1
  `).get(...args);
}

function findReservationsById(db, id) {
  return db.prepare('SELECT convertedReservationId FROM read_reservations WHERE id = ?').get(id);
}

function findReservationInstallmentsByReservationId(db, reservationId) {
  return db.prepare('SELECT 1 FROM reservation_installments WHERE reservationId = ? LIMIT 1').get(reservationId);
}

function updatePaymentLinksCancelReason(db, UNSETTLED_SQL, REFUNDED, id, ...UNSETTLED_REASONS) {
  return db.prepare(`UPDATE payment_links SET cancelReason = ? WHERE id = ? AND ${UNSETTLED_SQL}`).run(REFUNDED, id, ...UNSETTLED_REASONS);
}

module.exports = {
  findPaymentLinksByReservationId,
  findReservationsById,
  findReservationInstallmentsByReservationId,
  updatePaymentLinksCancelReason,
};
