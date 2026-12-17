/**
 * SQL moved out of server/scripts/diagnose-shared-clients.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

module.exports = {
  findSqliteMasterByTypeAndName,
  pragmaTableInfo,
};
