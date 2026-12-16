/**
 * SQL moved out of server/src/domains/payments/utils/publicPaymentMode.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT depositAmount FROM read_reservations WHERE id = ?').get(id);
}

function findPropertiesById(db, id) {
  return db.prepare('SELECT depositEnabled FROM read_properties WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
  findPropertiesById,
};
