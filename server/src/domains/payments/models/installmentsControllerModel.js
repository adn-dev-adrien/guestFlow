/**
 * SQL moved out of server/src/domains/payments/controllers/installmentsController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
};
