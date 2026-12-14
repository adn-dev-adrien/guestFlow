/**
 * SQL moved out of server/src/domains/payments/controllers/paymentsController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare(`
    SELECT r.emailLanguage AS reservationLang, c.emailLanguage AS clientLang
    FROM reservations r LEFT JOIN clients c ON c.id = r.clientId WHERE r.id = ?
  `).get(id);
}

function findReservationsByIdAndKind(db, taxOnArrivalSql, id) {
  return db.prepare(`
      SELECT r.*, ${taxOnArrivalSql} AS taxOnArrival
        FROM reservations r WHERE r.id = ? AND r.kind = 'reservation'`).get(id);
}

module.exports = {
  findReservationsById,
  findReservationsByIdAndKind,
};
