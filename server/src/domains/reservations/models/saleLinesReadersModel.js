/**
 * SQL moved out of server/src/domains/reservations/utils/saleLinesReaders.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationsColumns(database) {
  return database.prepare('PRAGMA table_info(reservations)').all();
}

function setReadsSaleLines(database, value, id) {
  return database.prepare('UPDATE reservations SET readsSaleLines = ? WHERE id = ?').run(value, id);
}

module.exports = { listReservationsColumns, setReadsSaleLines };
