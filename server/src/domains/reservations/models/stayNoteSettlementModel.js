/**
 * SQL moved out of server/src/domains/reservations/utils/stayNoteSettlement.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, reservationId) {
  return db.prepare('SELECT midStaySettledNotes FROM reservations WHERE id = ?').get(reservationId);
}

function updateReservationsMidStaySettledNotes(db, json, reservationId) {
  return db.prepare("UPDATE reservations SET midStaySettledNotes = ?, updatedAt = datetime('now') WHERE id = ?").run(json, reservationId);
}

module.exports = {
  findReservationsById,
  updateReservationsMidStaySettledNotes,
};
