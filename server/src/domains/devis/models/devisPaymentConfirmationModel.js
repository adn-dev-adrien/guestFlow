/**
 * SQL moved out of server/src/domains/devis/utils/devisPaymentConfirmation.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function findReservationsFirstNameLastNameById(db, id) {
  return db.prepare('SELECT c.firstName, c.lastName FROM reservations r LEFT JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?').get(id);
}

function findReservationsDepositAmountById(db, reservationId) {
  return db.prepare('SELECT depositAmount FROM reservations WHERE id = ?').get(reservationId);
}

function findReservationsDevisNumberById(db, id) {
  return db.prepare('SELECT devisNumber FROM reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
  findReservationsFirstNameLastNameById,
  findReservationsDepositAmountById,
  findReservationsDevisNumberById,
};
