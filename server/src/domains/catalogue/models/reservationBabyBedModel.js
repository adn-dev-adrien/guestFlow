// What a reservation stored about cots, read by utils/babyBedSupplement.js.

function babyBedsOf(database, id) {
  return database.prepare('SELECT babyBeds FROM reservations WHERE id = ?').get(id);
}

function hasOptionLine(database, reservationId, optionId) {
  return Boolean(database.prepare('SELECT 1 AS present FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(reservationId, optionId));
}

module.exports = { babyBedsOf, hasOptionLine };
