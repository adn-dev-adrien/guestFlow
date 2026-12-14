/**
 * SQL moved out of server/src/domains/reservations/utils/staySeams.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsByIdAndKind(db, id) {
  return db.prepare("SELECT * FROM reservations WHERE id = ? AND kind = 'devis' AND convertedReservationId IS NULL").get(id);
}

module.exports = {
  findReservationsByIdAndKind,
};
