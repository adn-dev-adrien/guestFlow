// The reads behind the guest e-mail sequence plan (utils/guestEmailSequenceRunner.js).

function clientsByIds(database, chunk) {
  return database.prepare(`SELECT * FROM read_clients WHERE id IN (${chunk.map(() => '?').join(', ')})`).all(...chunk);
}

function staysInWindow(database, from, to) {
  return database.prepare(`
    SELECT * FROM read_reservations
     WHERE COALESCE(kind, 'reservation') IN ('reservation', 'cancelled')
       AND (   date(createdAt) BETWEEN @from AND @to
            OR date(startDate, '-7 days') BETWEEN @from AND @to
            OR date(startDate, '-2 days') BETWEEN @from AND @to
            OR date(endDate, '+1 day') BETWEEN @from AND @to)
  `).all({ from, to });
}

function seasonStayRows(database) {
  return database.prepare("SELECT * FROM read_reservations WHERE COALESCE(kind, 'reservation') = 'reservation' AND clientId IS NOT NULL").all();
}

function hasReservationNumber(database) {
  return database.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'reservationNumber');
}

function stayLabelRows(database, hasNumber, chunk) {
  return database.prepare(`
      SELECT r.id, ${hasNumber ? 'r.reservationNumber' : "'' AS reservationNumber"}, r.clientId, p.name AS propertyName
        FROM read_reservations r LEFT JOIN read_properties p ON p.id = r.propertyId
       WHERE r.id IN (${chunk.map(() => '?').join(', ')})
    `).all(...chunk);
}

module.exports = { clientsByIds, staysInWindow, seasonStayRows, hasReservationNumber, stayLabelRows };
