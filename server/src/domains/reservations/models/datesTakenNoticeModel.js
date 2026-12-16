/**
 * SQL moved out of server/src/domains/reservations/utils/datesTakenNotice.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare(`
    SELECT r.id, r.kind, r.devisStatus, r.convertedReservationId, r.startDate, r.endDate, r.reservationNumber, r.platform,
           r.clientId, c.firstName, c.lastName, p.name AS propertyName
      FROM reservations r
      LEFT JOIN read_clients c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
     WHERE r.id = ?
  `).get(id);
}

function listPaymentLinksByCancelReasonAndReservationId(db, DATES_TAKEN, reservationId, convertedReservationId) {
  return require('../ports/payments').listPaymentLinksByCancelReasonAndReservationId(db, DATES_TAKEN, reservationId, convertedReservationId);
}

function findDatesTakenNoticesByReservationIdAndConvertedReservationId(db, reservationId, convertedReservationId) {
  return db.prepare(`
    SELECT 1 FROM dates_taken_notices
     WHERE reservationId = ? OR reservationId IN (SELECT id FROM reservations WHERE convertedReservationId = ?) LIMIT 1
  `).get(reservationId, convertedReservationId);
}

function findReservationsClientIdById(db, id) {
  return db.prepare('SELECT clientId FROM reservations WHERE id = ?').get(id);
}

function findEmailLogByReservationIdAndOccurrenceKey(db, id, occurrenceKeyOf) {
  return db.prepare('SELECT id FROM email_log WHERE reservationId = ? AND occurrenceKey = ? ORDER BY id DESC LIMIT 1').get(id, occurrenceKeyOf);
}

function listPaymentLinksByStatusAndCancelReason(db, DATES_TAKEN) {
  return require('../ports/payments').listPaymentLinksByStatusAndCancelReason(db, DATES_TAKEN);
}

function listDatesTakenNoticesByAcknowledgedAtAndKind(db, today) {
  return db.prepare(`
    SELECT n.id, n.reservationId, n.takenByReservationId, n.noticeStatus, n.noticeReason,
           r.startDate, r.endDate, c.firstName, c.lastName, p.name AS propertyName
      FROM dates_taken_notices n
      JOIN reservations r ON r.id = n.reservationId
      LEFT JOIN read_clients c ON c.id = r.clientId
      LEFT JOIN read_properties p ON p.id = r.propertyId
     WHERE n.acknowledgedAt IS NULL AND r.kind IN ('devis', 'reservation') AND date(r.endDate) >= date(?)
     ORDER BY n.createdAt DESC, n.id DESC
  `).all(today);
}

module.exports = {
  findReservationsById,
  listPaymentLinksByCancelReasonAndReservationId,
  findDatesTakenNoticesByReservationIdAndConvertedReservationId,
  findReservationsClientIdById,
  findEmailLogByReservationIdAndOccurrenceKey,
  listPaymentLinksByStatusAndCancelReason,
  listDatesTakenNoticesByAcknowledgedAtAndKind,
};
