/**
 * SQL moved out of server/src/domains/reservations/utils/departureChargeLines.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservation_custom_options)').all();
}

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'departure_line_deletes'").get();
}

function insertDepartureLineDeletes(db, value) {
  return db.prepare('INSERT OR IGNORE INTO departure_line_deletes (id) VALUES (?)').run(value);
}

function deleteReservationCustomOptionsById(db, id) {
  return db.prepare('DELETE FROM reservation_custom_options WHERE id = ?').run(id);
}

function deleteDepartureLineDeletesById(db, id) {
  return db.prepare('DELETE FROM departure_line_deletes WHERE id = ?').run(id);
}

function listReservationCustomOptionsByReservationIdAndSasLineKey(db, DEPARTURE_LINE_PREFIX, reservationId) {
  return db.prepare(`SELECT * FROM reservation_custom_options WHERE reservationId = ? AND sasLineKey LIKE '${DEPARTURE_LINE_PREFIX}%' ORDER BY sortOrder, id`).all(reservationId);
}

function findReservationCustomOptionsByReservationId(db, reservationId) {
  return db.prepare('SELECT COALESCE(MAX(sortOrder), -1) AS m FROM reservation_custom_options WHERE reservationId = ?').get(reservationId);
}

function updateReservationCustomOptionsJoin(db, join, ...args) {
  return db.prepare(`UPDATE reservation_custom_options SET ${join} WHERE id = ?`).run(...args);
}

function insertReservationCustomOptions(db, names, join, ...names2) {
  return db.prepare(`INSERT INTO reservation_custom_options (${names}) VALUES (${join})`).run(...names2);
}

module.exports = {
  pragmaTableInfo,
  findSqliteMasterByTypeAndName,
  insertDepartureLineDeletes,
  deleteReservationCustomOptionsById,
  deleteDepartureLineDeletesById,
  listReservationCustomOptionsByReservationIdAndSasLineKey,
  findReservationCustomOptionsByReservationId,
  updateReservationCustomOptionsJoin,
  insertReservationCustomOptions,
};
