/**
 * SQL moved out of server/src/domains/reservations/controllers/propertyArrivalFactsController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findPropertiesById(db, id) {
  return db.prepare('SELECT 1 FROM read_properties WHERE id = ?').get(id);
}

module.exports = {
  findPropertiesById,
};
