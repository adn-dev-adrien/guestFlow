/**
 * SQL moved out of server/src/domains/reservations/utils/insuranceOffer.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findOptionsByIsCancellationInsurance(db) {
  return db.prepare('SELECT id FROM read_options WHERE isCancellationInsurance = 1 ORDER BY id LIMIT 1').get();
}

function findReservationOptionsByReservationIdAndOptionId(db, reservationId, optionId) {
  return db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(reservationId, optionId);
}

function findOptionsById(db, optionId) {
  return db.prepare('SELECT * FROM read_options WHERE id = ?').get(optionId);
}

module.exports = {
  findOptionsByIsCancellationInsurance,
  findReservationOptionsByReservationIdAndOptionId,
  findOptionsById,
};
