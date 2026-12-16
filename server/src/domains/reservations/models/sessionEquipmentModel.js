/**
 * SQL moved out of server/src/domains/reservations/utils/sessionEquipment.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findResourcesById(db, id) {
  return db.prepare('SELECT equipmentArticleRef, sessionMaxPeople FROM read_resources WHERE id = ?').get(id);
}

function listReservationResourcesByReservationIdAndSessions(db, reservationId) {
  return db.prepare('SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL').all(reservationId);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservation_options)').all();
}

function listReservationOptionsByReservationId(db, ph0, reservationId) {
  return db.prepare(`SELECT lineId, optionId, quantity, ${ph0} FROM reservation_options WHERE reservationId = ? AND COALESCE(sasArrivalOrigin, 0) = 1`).all(reservationId);
}

function listReservationResourcesResourceIdByReservationId(db, reservationId) {
  return db.prepare('SELECT resourceId FROM reservation_resources WHERE reservationId = ?').all(reservationId);
}

function findOptionsCountsAsBathrobeById(db, optionId) {
  return db.prepare('SELECT countsAsBathrobe FROM read_options WHERE id = ?').get(optionId);
}

function findReservationsById(db, id) {
  return db.prepare('SELECT arrivalExtrasBaseline FROM reservations WHERE id = ?').get(id);
}

function listReservationOptionsByReservationIdAndOptionId(db, reservationId, optionId) {
  return db.prepare('SELECT quantity, totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ? AND quantity > 0 AND totalPrice > 0 ORDER BY lineId').all(reservationId, optionId);
}

function findOptionsTitleById(db, optionId) {
  return db.prepare('SELECT title FROM read_options WHERE id = ?').get(optionId);
}

function listReservationResourcesResourceIdSessionsByReservationId(db, reservationId) {
  return db.prepare('SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ?').all(reservationId);
}

module.exports = {
  findResourcesById,
  listReservationResourcesByReservationIdAndSessions,
  pragmaTableInfo,
  listReservationOptionsByReservationId,
  listReservationResourcesResourceIdByReservationId,
  findOptionsCountsAsBathrobeById,
  findReservationsById,
  listReservationOptionsByReservationIdAndOptionId,
  findOptionsTitleById,
  listReservationResourcesResourceIdSessionsByReservationId,
};
