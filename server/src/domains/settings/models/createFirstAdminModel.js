/**
 * SQL moved out of server/scripts/create-first-admin.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migrations'").get();
}

function listSqliteMaster(db) {
  return db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND type <> 'view' ORDER BY type, name").all();
}

function listMigrations(db) {
  return db.prepare('SELECT name FROM read_migrations ORDER BY name').all();
}

function runVacuum(db, copy) {
  return db.prepare('VACUUM INTO ?').run(copy);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  listSqliteMaster,
  listMigrations,
  runVacuum,
};
