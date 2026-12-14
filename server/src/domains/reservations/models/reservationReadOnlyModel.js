/**
 * SQL moved out of server/src/domains/reservations/utils/reservationReadOnly.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare('SELECT kind FROM reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
};
