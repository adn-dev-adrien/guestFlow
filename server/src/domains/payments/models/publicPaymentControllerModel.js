/**
 * SQL moved out of server/src/domains/payments/controllers/public/publicPaymentController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
}

function findPropertiesById(db, propertyId) {
  return db.prepare('SELECT name FROM read_properties WHERE id = ?').get(propertyId);
}

function findPaymentLinksLastLookAtById(db, id) {
  return db.prepare('SELECT lastLookAt FROM payment_links WHERE id = ?').get(id);
}

function findPaymentLinksLastLookAtRemoteCancelPendingAtById(db, id) {
  return db.prepare('SELECT lastLookAt, remoteCancelPendingAt FROM payment_links WHERE id = ?').get(id);
}

function findReservationsConvertedReservationIdById(db, id) {
  return db.prepare('SELECT convertedReservationId FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
  findPropertiesById,
  findPaymentLinksLastLookAtById,
  findPaymentLinksLastLookAtRemoteCancelPendingAtById,
  findReservationsConvertedReservationIdById,
};
