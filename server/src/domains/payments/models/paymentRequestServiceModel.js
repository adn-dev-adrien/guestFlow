/**
 * SQL moved out of server/src/domains/payments/utils/paymentRequestService.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare(`
      SELECT res.*, c.firstName, c.lastName, p.name AS propertyName
      FROM read_reservations res
      LEFT JOIN read_clients c ON c.id = res.clientId
      LEFT JOIN read_properties p ON p.id = res.propertyId
      WHERE res.id = ?`).get(id);
}

function findReservationsDepositPaidBalancePaidConvertedReservationIdById(db, id) {
  return db.prepare('SELECT depositPaid, balancePaid, complementPaid, convertedReservationId FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsDepositPaidBalancePaidById(db, convertedReservationId) {
  return db.prepare('SELECT depositPaid, balancePaid, complementPaid FROM read_reservations WHERE id = ?').get(convertedReservationId);
}

function findStayRowById(db, id) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsConvertedReservationIdById(db, id) {
  return db.prepare('SELECT convertedReservationId FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsIdKindById(db, id) {
  return db.prepare('SELECT id, kind FROM read_reservations WHERE id = ?').get(id);
}

function findStayMoneyById(db, id) {
  return db.prepare('SELECT id, kind, depositAmount, balanceAmount, finalPrice, touristTaxTotal, depositPaid, balancePaid, complementAmount FROM read_reservations WHERE id = ?').get(id);
}

function findPaymentLinksByStatusAndRemoteCancelPendingAt(db, where, ...params) {
  return db.prepare(`
    SELECT * FROM payment_links
     WHERE ${where} AND status = 'expired' AND (remoteCancelPendingAt IS NOT NULL OR lastLookAt IS NOT NULL) AND providerLinkId IS NOT NULL
     ORDER BY id DESC LIMIT 1
  `).get(...params);
}

function listPaymentLinksByStatusAndCancelReason(db, where, ...args) {
  return db.prepare(`
    SELECT * FROM payment_links
     WHERE ${where} AND status = 'cancelled' AND cancelReason = ? AND remoteCancelPendingAt IS NULL AND lastLookAt IS NOT NULL
       AND providerLinkId IS NOT NULL
     ORDER BY id DESC
  `).all(...args);
}

function listPaymentLinksIdByStatusAndCancelReason(db, where, ...args) {
  return db.prepare(`
    SELECT id FROM payment_links
     WHERE ${where} AND status = 'cancelled' AND cancelReason IN (?, ?) AND remoteCancelPendingAt IS NOT NULL AND providerLinkId IS NOT NULL
     ORDER BY id DESC
  `).all(...args);
}

function findReservationsKindById(db, id) {
  return db.prepare('SELECT kind FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsIdKindConvertedReservationIdById(db, id) {
  return db.prepare('SELECT id, kind, convertedReservationId FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsIdKindDepositAmountById(db, id) {
  return db.prepare('SELECT id, kind, depositAmount FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
  findReservationsDepositPaidBalancePaidConvertedReservationIdById,
  findReservationsDepositPaidBalancePaidById,
  findStayRowById,
  findReservationsConvertedReservationIdById,
  findReservationsIdKindById,
  findStayMoneyById,
  findPaymentLinksByStatusAndRemoteCancelPendingAt,
  listPaymentLinksByStatusAndCancelReason,
  listPaymentLinksIdByStatusAndCancelReason,
  findReservationsKindById,
  findReservationsIdKindConvertedReservationIdById,
  findReservationsIdKindDepositAmountById,
};
