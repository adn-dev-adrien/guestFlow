/**
 * SQL moved out of server/src/domains/payments/utils/paymentLinkWithdrawal.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsKindConvertedReservationIdById(db, id) {
  return db.prepare('SELECT kind, convertedReservationId FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsKindById(db, id) {
  return db.prepare('SELECT kind FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsKindConvertedReservationIdById,
  findReservationsKindById,
};
