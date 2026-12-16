/**
 * What the payments read of the e-mail tables (specs/tech/owner-read-views.md, rule 6): the log and the manual queue are above the payments,
 * so the installment notice pass asks through the payments `emails` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function findEmailLogByTemplateIdAndReservationId(db, ph0, ...prest0) {
  return db.prepare(`SELECT 1 FROM email_log WHERE templateId = ? AND reservationId = ? AND occurrenceKey = ? AND status IN ('sent', 'acknowledged-skip')${ph0} LIMIT 1`).get(...prest0);
}

function listEmailManualQueueByTemplateId(db, id) {
  return db.prepare('SELECT reservationId, occurrenceKey FROM email_manual_queue WHERE templateId = ?').all(id);
}

module.exports = {
  findEmailLogByTemplateIdAndReservationId,
  listEmailManualQueueByTemplateId,
};
