/**
 * SQL moved out of server/scripts/seed-plugin-data.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertClients(db) {
  return db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Camille', 'Retrait', 'camille.retrait@example.test')").run();
}

module.exports = {
  insertClients,
};
