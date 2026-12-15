/**
 * The `dates_taken_notices` table (specs/payments/payment-link-lifecycle.md rules 43-45, 64-66): the claim a stay holds on its guest notice, its outcome,
 * and the operator's « Vu ». Moved verbatim from `reservations/utils/datesTakenNotice.js` (specs/tech/architecture-boundaries.md rule 5):
 * one function per statement, the database as first argument.
 */

function claimNotice(db, reservationId, takenByReservationId, createdAt) {
  return db.prepare(`
    INSERT INTO dates_taken_notices (reservationId, takenByReservationId, noticeStatus, noticeReason, createdAt)
    VALUES (?, ?, 'sending', NULL, ?)
    ON CONFLICT(reservationId) DO NOTHING
  `).run(reservationId, takenByReservationId, createdAt);
}

function markNoticeSent(db, emailLogId, reservationId) {
  return db.prepare("UPDATE dates_taken_notices SET noticeStatus = 'sent', noticeReason = NULL, emailLogId = ? WHERE reservationId = ? AND noticeStatus = 'sending'").run(emailLogId, reservationId);
}

function markNoticeNotSent(db, reason, emailLogId, reservationId) {
  return db.prepare("UPDATE dates_taken_notices SET noticeStatus = 'not-sent', noticeReason = ?, emailLogId = ? WHERE reservationId = ? AND noticeStatus = 'sending'").run(reason, emailLogId, reservationId);
}

function acknowledgeNotice(db, acknowledgedAt, id) {
  return db.prepare('UPDATE dates_taken_notices SET acknowledgedAt = ? WHERE id = ? AND acknowledgedAt IS NULL').run(acknowledgedAt, id);
}

module.exports = { claimNotice, markNoticeSent, markNoticeNotSent, acknowledgeNotice };
