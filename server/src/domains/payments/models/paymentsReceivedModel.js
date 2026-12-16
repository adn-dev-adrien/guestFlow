/**
 * SQL moved out of server/src/domains/payments/utils/paymentsReceived.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(payment_links)').all();
}

function listPaymentLinksByStatusAndType(db, join, noteLinks, ...ANNOUNCED_TYPES) {
  return db.prepare(`
    SELECT id, reservationId, type, amountCents, paidAt FROM payment_links
     WHERE status = 'paid' AND (type IN (${join}) ${noteLinks})
       AND paidAt IS NOT NULL AND datetime(paidAt) > datetime('now', '-24 hours')
     ORDER BY datetime(paidAt) DESC, id DESC`).all(...ANNOUNCED_TYPES);
}

function countReservationInstallmentsByReservationIdAndPaid(db, reservationId) {
  return db.prepare('SELECT COUNT(*) AS n FROM reservation_installments WHERE reservationId = ? AND paid = 0').get(reservationId);
}

function findReservationsById(db, id) {
  return db.prepare('SELECT balancePaid, balancePaidCash, installmentsTarget FROM read_reservations WHERE id = ?').get(id);
}

function findStayById(db, id) {
  return db.prepare(`
  SELECT r.id, r.kind, r.convertedReservationId, r.startDate, r.endDate, c.firstName, c.lastName, p.name AS propertyName
    FROM read_reservations r
    LEFT JOIN read_clients c    ON c.id = r.clientId
    LEFT JOIN read_properties p ON p.id = r.propertyId
   WHERE r.id = ?`).get(id);
}

module.exports = {
  findStayById,
  pragmaTableInfo,
  listPaymentLinksByStatusAndType,
  countReservationInstallmentsByReservationIdAndPaid,
  findReservationsById,
};
