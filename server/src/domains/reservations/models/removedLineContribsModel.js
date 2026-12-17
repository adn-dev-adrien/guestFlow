/**
 * SQL moved out of server/src/domains/reservations/utils/removedLineContribs.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function tableColumns(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function findReservationsById(db, reservationId) {
  return db.prepare('SELECT removedLineContribs AS raw FROM reservations WHERE id = ?').get(reservationId);
}

function updateReservationsRemovedLineContribs(db, json, reservationId) {
  return db.prepare('UPDATE reservations SET removedLineContribs = ? WHERE id = ?').run(json, reservationId);
}

function listReservationOptionLines(db, lineIdColumn, reservationId) {
  return db.prepare(`SELECT ${lineIdColumn}ro.optionId, o.title AS label, ro.acompteContribTtc, ro.soldeContribTtc
      FROM reservation_options ro LEFT JOIN read_options o ON o.id = ro.optionId WHERE ro.reservationId = ?`).all(reservationId);
}

function listReservationCustomOptionLines(db, notDepartureCharge, reservationId) {
  return db.prepare(`SELECT id AS customOptionId, description AS label, acompteContribTtc, soldeContribTtc FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge}`).all(reservationId);
}

function listReservationResourceLines(db, lineIdColumn, reservationId) {
  return db.prepare(`SELECT ${lineIdColumn}rr.resourceId, r.name AS label, rr.acompteContribTtc, rr.soldeContribTtc
      FROM reservation_resources rr LEFT JOIN read_resources r ON r.id = rr.resourceId WHERE rr.reservationId = ?`).all(reservationId);
}

module.exports = {
  listReservationOptionLines,
  listReservationCustomOptionLines,
  listReservationResourceLines,
  pragmaTableInfo,
  tableColumns,
  findReservationsById,
  updateReservationsRemovedLineContribs,
};
