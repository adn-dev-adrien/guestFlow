/**
 * SQL moved out of server/src/domains/payments/utils/installmentNoticeRunner.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findEmailLogByTemplateIdAndReservationId(db, ph0, ...prest0) {
  return db.prepare(`SELECT 1 FROM email_log WHERE templateId = ? AND reservationId = ? AND occurrenceKey = ? AND status IN ('sent', 'acknowledged-skip')${ph0} LIMIT 1`).get(...prest0);
}

function listReservationInstallmentsByPaidAndCancelledAt(db, today) {
  return db.prepare(`
    SELECT i.id, i.reservationId, i.number, i.dueDate
      FROM reservation_installments i
      JOIN read_reservations r ON r.id = i.reservationId
     WHERE i.paid = 0 AND COALESCE(r.kind, 'reservation') = 'reservation' AND r.cancelledAt IS NULL
       AND is_direct_channel(r.platform) = 1 AND date(r.startDate) > date(?)
     ORDER BY i.reservationId, i.number`).all(today);
}

function listEmailManualQueueByTemplateId(db, id) {
  return db.prepare('SELECT reservationId, occurrenceKey FROM email_manual_queue WHERE templateId = ?').all(id);
}

module.exports = {
  findEmailLogByTemplateIdAndReservationId,
  listReservationInstallmentsByPaidAndCancelledAt,
  listEmailManualQueueByTemplateId,
};
