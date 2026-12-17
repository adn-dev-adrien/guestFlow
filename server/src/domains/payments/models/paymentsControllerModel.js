/**
 * SQL moved out of server/src/domains/payments/controllers/paymentsController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare(`
    SELECT r.emailLanguage AS reservationLang, c.emailLanguage AS clientLang
    FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?
  `).get(id);
}

function findReservationsByIdAndKind(db, taxOnArrivalSql, id) {
  return db.prepare(`
      SELECT r.*, ${taxOnArrivalSql} AS taxOnArrival
        FROM read_reservations r WHERE r.id = ? AND r.kind = 'reservation'`).get(id);
}

// The frozen split state of a plan's installments, in plan order (rule 10 counts what was collected already).
function listInstallmentSplitsByReservationId(db, reservationId) {
  try {
    return db.prepare('SELECT paid, paidSplit FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(reservationId);
  } catch {
    return [];
  }
}

module.exports = {
  listInstallmentSplitsByReservationId,
  findReservationsById,
  findReservationsByIdAndKind,
};
