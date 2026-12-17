/**
 * SQL moved out of server/src/domains/devis/utils/devisPaymentsHome.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsByIdAndKind(db, devisId) {
  return db.prepare("SELECT id FROM read_reservations WHERE id = ? AND kind = 'devis'").get(devisId);
}

module.exports = {
  findReservationsByIdAndKind,
};
