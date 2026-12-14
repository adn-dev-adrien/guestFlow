/**
 * SQL moved out of server/src/domains/payments/utils/paymentPollRunner.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertReservationHistory(db, value, json) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)").run(value, json);
}

function updateReservationsBookingConflictAt(db, toISOString, reservationId) {
  return db.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND bookingConflictAt IS NULL').run(toISOString, reservationId);
}

module.exports = {
  insertReservationHistory,
  updateReservationsBookingConflictAt,
};
