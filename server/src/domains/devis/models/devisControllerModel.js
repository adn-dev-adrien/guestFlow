/**
 * SQL moved out of server/src/domains/devis/controllers/devisController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findClientsById(db, id) {
  return db.prepare('SELECT 1 FROM read_clients WHERE id = ?').get(id);
}

module.exports = {
  findClientsById,
};
