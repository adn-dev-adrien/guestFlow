/**
 * SQL moved out of server/src/domains/payments/models/standaloneSalesModel.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function insertClients(db) {
  return db.prepare("INSERT INTO clients (lastName, firstName, notes, isPassage) VALUES ('Passage', '', 'Client partagé des ventes sans nom (ventes hors séjour).', 1)").run();
}

module.exports = {
  insertClients,
};
