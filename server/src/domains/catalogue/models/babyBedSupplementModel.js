/**
 * SQL moved out of server/src/domains/catalogue/utils/babyBedSupplement.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findBabyBedsOfStay(database, id) {
  return database.prepare('SELECT babyBeds FROM reservations WHERE id = ?').get(id);
}

function findOptionLineOfStay(database, id, optionId) {
  return database.prepare('SELECT 1 AS present FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(id, optionId);
}

module.exports = { findBabyBedsOfStay, findOptionLineOfStay };
