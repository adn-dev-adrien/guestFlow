/**
 * SQL moved out of server/src/domains/reservations/utils/stayTransferReference.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsByKindAndConvertedReservationId(db, convertedReservationId) {
  return db.prepare("SELECT devisNumber FROM reservations WHERE kind = 'devis' AND convertedReservationId = ? ORDER BY id LIMIT 1").get(convertedReservationId);
}

module.exports = {
  findReservationsByKindAndConvertedReservationId,
};
