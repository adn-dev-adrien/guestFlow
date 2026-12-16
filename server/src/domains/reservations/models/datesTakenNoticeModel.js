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
  return require('../ports/calendar').findDatesTakenNoticesByReservationIdAndConvertedReservationId(db, reservationId, convertedReservationId);
}

function findReservationsClientIdById(db, id) {
  return db.prepare('SELECT clientId FROM reservations WHERE id = ?').get(id);
}

function findEmailLogByReservationIdAndOccurrenceKey(db, id, occurrenceKeyOf) {
  return require('../ports/emails').findEmailLogByReservationIdAndOccurrenceKey(db, id, occurrenceKeyOf);
}

function listPaymentLinksByStatusAndCancelReason(db, DATES_TAKEN) {
  return require('../ports/payments').listPaymentLinksByStatusAndCancelReason(db, DATES_TAKEN);
}

function listDatesTakenNoticesByAcknowledgedAtAndKind(db, today) {
  return require('../ports/calendar').listDatesTakenNoticesByAcknowledgedAtAndKind(db, today);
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
