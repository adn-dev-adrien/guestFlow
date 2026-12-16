/**
 * SQL moved out of server/src/domains/payments/utils/installmentNoticeRunner.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findEmailLogByTemplateIdAndReservationId(db, ph0, ...prest0) {
  return require('../ports/emails').findEmailLogByTemplateIdAndReservationId(db, ph0, ...prest0);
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
  return require('../ports/emails').listEmailManualQueueByTemplateId(db, id);
}

module.exports = {
  findEmailLogByTemplateIdAndReservationId,
  listReservationInstallmentsByPaidAndCancelledAt,
  listEmailManualQueueByTemplateId,
};
