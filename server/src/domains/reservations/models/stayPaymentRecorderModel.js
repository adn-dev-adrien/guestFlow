/**
 * SQL moved out of server/src/domains/reservations/utils/stayPaymentRecorder.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertReservationHistory(db, id, json) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'payment_capture_failed', ?)").run(id, json);
}

function updateReservationsFlag(db, flag, date, date2, id) {
  return db.prepare(`UPDATE reservations SET ${flag} = 1, ${date} = ?, updatedAt = datetime('now') WHERE id = ?`).run(date2, id);
}

module.exports = {
  insertReservationHistory,
  updateReservationsFlag,
};
