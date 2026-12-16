/**
 * SQL moved out of server/src/domains/reservations/utils/strictestMinNights.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findPropertiesById(db, propertyId) {
  return db.prepare('SELECT id, name FROM read_properties WHERE id = ?').get(propertyId);
}

module.exports = {
  findPropertiesById,
};
