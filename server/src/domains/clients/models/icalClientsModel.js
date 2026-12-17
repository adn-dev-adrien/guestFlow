// Placeholder clients created by the iCal import (specs/platforms/ical-import-hardening.md rule 1).

const { noResourceBookingSql } = require('../utils/deletionGuard');
const clientStays = require('../ports/clientStays');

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

// The clients no stay names are asked of the reservations domain through the port, then deleted by id (specs/tech/owner-read-views.md, rule 6).
const CHUNK = 500;

function deleteWithoutStay(db, candidates) {
  const orphans = [];
  for (let i = 0; i < candidates.length; i += CHUNK) orphans.push(...clientStays.listClientIdsWithoutStay(db, candidates.slice(i, i + CHUNK)));
  const del = db.prepare('DELETE FROM clients WHERE id = ?');
  return orphans.reduce((changes, id) => changes + del.run(id).changes, 0);
}

function deleteOrphanPlaceholders(db, empty) {
  const candidates = db.prepare(`
    SELECT id FROM clients
    WHERE firstName = 'Ical'
      ${empty.length ? `AND ${empty.join(' AND ')}` : ''}${noResourceBookingSql(db, 'clients')}
  `).all().map((row) => row.id);
  return deleteWithoutStay(db, candidates);
}

function deleteOrphanImportClients(db) {
  const candidates = db.prepare(`
    SELECT id FROM clients
    WHERE notes LIKE 'iCal {%'${noResourceBookingSql(db, 'clients')}
  `).all().map((row) => row.id);
  return deleteWithoutStay(db, candidates);
}

module.exports = {
  insertPlaceholder, byId, renameStatement, insertPlaceholderStatement, deleteOrphanPlaceholders, deleteOrphanImportClients,
};
