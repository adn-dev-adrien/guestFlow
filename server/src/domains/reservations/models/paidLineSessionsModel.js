/**
 * SQL moved out of server/src/domains/reservations/utils/paidLineSessions.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationResourcesByReservationId(db, reservationId) {
  return db.prepare('SELECT lineId, sessions, quantity FROM reservation_resources WHERE reservationId = ?').all(reservationId);
}

module.exports = {
  listReservationResourcesByReservationId,
};
