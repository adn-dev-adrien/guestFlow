/**
 * SQL moved out of server/src/domains/reservations/utils/heldOccupancyRows.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareSelectReservationsById(db) {
  return db.prepare(`
    SELECT r.platform, r.departureSasDoneAt, c.firstName, c.lastName FROM reservations r LEFT JOIN read_clients c ON c.id = r.clientId WHERE r.id = ?
  `);
}

module.exports = {
  prepareSelectReservationsById,
};
