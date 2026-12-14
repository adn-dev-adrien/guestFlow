/**
 * SQL moved out of server/src/domains/reservations/utils/reservationNumber.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationsByReservationNumber(db, pa0) {
  return db.prepare('SELECT reservationNumber FROM reservations WHERE reservationNumber LIKE ?').all(pa0);
}

function findReservationNumberRetiredByPrefix(db, prefix) {
  return db.prepare('SELECT lastIncrement FROM reservation_number_retired WHERE prefix = ?').get(prefix);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function findReservationsById(db, reservationId) {
  return db.prepare('SELECT reservationNumber, kind FROM reservations WHERE id = ?').get(reservationId);
}

function updateReservationsReservationNumber(db, generateReservationNumber, reservationId) {
  return db.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?').run(generateReservationNumber, reservationId);
}

function listReservationsIdCreatedAtByKindAndReservationNumber(db) {
  return db.prepare("SELECT id, createdAt FROM reservations WHERE kind = 'reservation' AND (reservationNumber IS NULL OR reservationNumber = '') ORDER BY datetime(createdAt), id").all();
}

function prepareUpdateReservationsReservationNumber(db) {
  return db.prepare("UPDATE reservations SET reservationNumber = ?, numberRepairedAt = datetime('now') WHERE id = ?");
}

function prepareUpdateReservationsReservationNumber2(db) {
  return db.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?');
}

function updateReservationsReservationNumber2(db) {
  return db.prepare(`
    UPDATE reservations
       SET reservationNumber = REPLACE(reservationNumber, '-', ''), updatedAt = datetime('now')
     WHERE kind = 'reservation'
       AND reservationNumber GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9]'
       AND NOT EXISTS (
         SELECT 1 FROM reservations r2
         WHERE r2.reservationNumber = REPLACE(reservations.reservationNumber, '-', '')
       )
  `).run();
}

function listReservationsByKindAndReservationNumber2(db) {
  return db.prepare("SELECT id, createdAt, propertyId, startDate, endDate FROM reservations WHERE kind = 'reservation' AND (reservationNumber IS NULL OR reservationNumber = '') ORDER BY datetime(createdAt), id").all();
}

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reservation_history'").get();
}

function prepareInsertReservationHistory(db) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)");
}

module.exports = {
  listReservationsByReservationNumber,
  findReservationNumberRetiredByPrefix,
  pragmaTableInfo,
  findReservationsById,
  updateReservationsReservationNumber,
  listReservationsIdCreatedAtByKindAndReservationNumber,
  prepareUpdateReservationsReservationNumber,
  prepareUpdateReservationsReservationNumber2,
  updateReservationsReservationNumber2,
  listReservationsByKindAndReservationNumber2,
  findSqliteMasterByTypeAndName,
  prepareInsertReservationHistory,
};
