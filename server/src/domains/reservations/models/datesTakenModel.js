/**
 * SQL moved out of server/src/domains/reservations/utils/datesTaken.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function listReservationsByKindAndPropertyId(db, columns, ph1, value, addIsoDays, addIsoDays2, ...excluded) {
  return db.prepare(`
    SELECT ${columns} FROM reservations
     WHERE kind = 'reservation' AND propertyId = ? AND endDate > ? AND startDate < ?
       ${ph1}
     ORDER BY startDate, id
  `).all(value, addIsoDays, addIsoDays2, ...excluded);
}

function prepareSelectReservationsById(db) {
  return db.prepare('SELECT id, kind, platform FROM reservations WHERE id = ?');
}

function findReservationsById(db, id) {
  return db.prepare('SELECT id, kind, convertedReservationId, propertyId, startDate, endDate FROM reservations WHERE id = ?').get(id);
}

function prepareSelectReservationsById2(db, ph0) {
  return db.prepare(`
    SELECT r.id, ${ph0}, r.startDate, r.endDate,
           c.firstName, c.lastName
      FROM reservations r LEFT JOIN clients c ON c.id = r.clientId WHERE r.id = ?
  `);
}

function findReservationsById2(db, id) {
  return db.prepare('SELECT id, propertyId, startDate, endDate FROM reservations WHERE id = ?').get(id);
}

module.exports = {
  pragmaTableInfo,
  listReservationsByKindAndPropertyId,
  prepareSelectReservationsById,
  findReservationsById,
  prepareSelectReservationsById2,
  findReservationsById2,
};
