/**
 * SQL moved out of server/src/domains/reservations/utils/stayMoney.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function findSqliteMasterByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function findReservationsById(db, ph0, id) {
  return db.prepare(`SELECT id${ph0} FROM reservations WHERE id = ?`).get(id);
}

function findReservationsExistsById(db, carriesMoneySql, id) {
  return db.prepare(`SELECT 1 FROM reservations r WHERE r.id = ? AND ${carriesMoneySql}`).get(id);
}

module.exports = {
  pragmaTableInfo,
  findSqliteMasterByTypeAndName,
  findReservationsById,
  findReservationsExistsById,
};
