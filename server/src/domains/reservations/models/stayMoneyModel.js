/**
 * SQL moved out of server/src/domains/reservations/utils/stayMoney.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, id) {
  return db.prepare(`SELECT id, convertedReservationId FROM reservations WHERE id = ?`).get(id);
}

function findReservationsExistsById(db, carriesMoneySql, id) {
  return db.prepare(`SELECT 1 FROM reservations r WHERE r.id = ? AND ${carriesMoneySql}`).get(id);
}

module.exports = {
  findReservationsById,
  findReservationsExistsById,
};
