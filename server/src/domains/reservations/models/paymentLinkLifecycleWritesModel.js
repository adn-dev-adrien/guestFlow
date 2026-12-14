/**
 * SQL moved out of server/src/domains/payments/utils/paymentLinkLifecycle.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareInsertReservationHistory(db) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)");
}

module.exports = {
  prepareInsertReservationHistory,
};
