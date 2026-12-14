// Placeholder clients created by the iCal import (specs/platforms/ical-import-hardening.md rule 1).

const { noResourceBookingSql } = require('../utils/deletionGuard');

function insertPlaceholder(database, lastName, firstName) {
  return Number(database.prepare("INSERT INTO clients (lastName, firstName, notes) VALUES (?, ?, '')").run(lastName, firstName).lastInsertRowid);
}

function byId(database, id) {
  return database.prepare('SELECT * FROM clients WHERE id = ?').get(id);
}

function renameStatement(database) {
  return database.prepare("UPDATE clients SET firstName = ?, lastName = ?, updatedAt = datetime('now') WHERE id = ?");
}

function insertPlaceholderStatement(database) {
  return database.prepare("INSERT INTO clients (lastName, firstName, notes) VALUES (?, ?, '')");
}

function deleteOrphanPlaceholders(db, empty) {
  return db.prepare(`
    DELETE FROM clients
    WHERE firstName = 'Ical'
      ${empty.length ? `AND ${empty.join(' AND ')}` : ''}
      AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.clientId = clients.id)${noResourceBookingSql(db, 'clients')}
  `).run().changes;
}

function deleteOrphanImportClients(db) {
  return db.prepare(`
    DELETE FROM clients
    WHERE NOT EXISTS (SELECT 1 FROM reservations WHERE reservations.clientId = clients.id)
      AND notes LIKE 'iCal {%'${noResourceBookingSql(db, 'clients')}
  `).run().changes;
}

module.exports = {
  insertPlaceholder, byId, renameStatement, insertPlaceholderStatement, deleteOrphanPlaceholders, deleteOrphanImportClients,
};
