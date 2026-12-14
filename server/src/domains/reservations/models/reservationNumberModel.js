/**
 * SQL moved out of server/src/domains/reservations/utils/reservationNumber.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationsByReservationNumber(db, pa0) {
  return db.prepare('SELECT reservationNumber FROM reservations WHERE reservationNumber LIKE ?').all(pa0);
}

function findReservationNumberRetiredByPrefix(db, prefix) {
  return db.prepare('SELECT lastIncrement FROM reservation_number_retired WHERE prefix = ?').get(prefix);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function findReservationsById(db, reservationId) {
  return db.prepare('SELECT reservationNumber, kind FROM reservations WHERE id = ?').get(reservationId);
}

function updateReservationsReservationNumber(db, generateReservationNumber, reservationId) {
  return db.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?').run(generateReservationNumber, reservationId);
}

module.exports = {
  listReservationsByReservationNumber,
  findReservationNumberRetiredByPrefix,
  pragmaTableInfo,
  findReservationsById,
  updateReservationsReservationNumber,
};
