/**
 * SQL moved out of server/src/domains/reservations/utils/occupancy.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

module.exports = {
  pragmaTableInfo,
};
