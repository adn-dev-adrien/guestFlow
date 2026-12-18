/**
 * SQL moved out of server/src/domains/reservations/utils/reservationQuoteContext.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsByKindAndConvertedReservationId(db, convertedReservationId) {
  return db.prepare("SELECT startDate, validUntil, depositAmount, platform FROM reservations WHERE kind = 'devis' AND convertedReservationId = ? ORDER BY id DESC LIMIT 1").get(convertedReservationId);
}

module.exports = {
  findReservationsByKindAndConvertedReservationId,
};
