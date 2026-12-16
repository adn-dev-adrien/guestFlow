/**
 * SQL moved out of server/src/domains/payments/utils/installmentPaidSplit.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationInstallmentsById(db, id) {
  return db.prepare('SELECT id, reservationId, amountCents FROM reservation_installments WHERE id = ?').get(id);
}

function findReservationsById(db, taxOnArrivalSql, reservationId) {
  return db.prepare(`SELECT r.*, ${taxOnArrivalSql} AS taxOnArrival
    FROM read_reservations r WHERE r.id = ?`).get(reservationId);
}

function listReservationInstallmentsByReservationId(db, reservationId) {
  return db.prepare('SELECT id, amountCents, paid, paidSplit FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(reservationId);
}

module.exports = {
  findReservationInstallmentsById,
  findReservationsById,
  listReservationInstallmentsByReservationId,
};
