// The platform a stay (and the reservation a devis became) was booked on.

function platformRow(database, stayId) {
  return database.prepare('SELECT platform, convertedReservationId FROM read_reservations WHERE id = ?').get(Number(stayId));
}

function platformOf(database, reservationId) {
  return database.prepare('SELECT platform FROM read_reservations WHERE id = ?').get(Number(reservationId));
}

module.exports = { platformRow, platformOf };
