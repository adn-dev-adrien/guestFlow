/**
 * SQL moved out of server/src/domains/clients/utils/clientHistory.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'client_history'").get();
}

function insertClientHistory(db, value, eventType, clientAudit, pa3, json) {
  return db.prepare('INSERT INTO client_history (clientId, eventType, source, actor, changesJson) VALUES (?,?,?,?,?)').run(value, eventType, clientAudit, pa3, json);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  insertClientHistory,
};
