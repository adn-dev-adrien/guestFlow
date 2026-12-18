/**
 * SQL moved out of server/src/domains/reservations/utils/cancelReservation.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareInsertRefundNettings(db) {
  return db.prepare('INSERT OR IGNORE INTO refund_nettings (avoirId, refundId) VALUES (?, ?)');
}

function updateCancellationCompensationsRefundId(db, refundId, compensationId) {
  return db.prepare('UPDATE cancellation_compensations SET refundId = ? WHERE id = ?').run(refundId, compensationId);
}

function updateReservationsCancellationKeptCents(db, cancellationKeptCents, cancellationIndemnityCents, reservationId) {
  return db.prepare('UPDATE reservations SET cancellationKeptCents = ?, cancellationIndemnityCents = ? WHERE id = ?').run(cancellationKeptCents, cancellationIndemnityCents, reservationId);
}

module.exports = {
  prepareInsertRefundNettings,
  updateCancellationCompensationsRefundId,
  updateReservationsCancellationKeptCents,
};
