/**
 * SQL moved out of server/src/domains/reservations/utils/supersededDuplicates.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsReservationNumberById(db, id) {
  return db.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(id);
}

function prepareUpdateReservationsBookingConflictAt(db) {
  return db.prepare("UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND ifnull(bookingConflictAt, '') = ''");
}

function prepareInsertReservationHistory(db) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)');
}

function findStayPlacementById(db, id) {
  return db.prepare('SELECT id, kind, propertyId, startDate, endDate FROM reservations WHERE id = ?').get(id);
}

function listReservationsIdStartDateEndDateByKindAndPropertyId(db, propertyId, id, endDate, startDate) {
  return db.prepare(`
    SELECT id, startDate, endDate FROM reservations
     WHERE kind = 'reservation' AND propertyId = ? AND id != ? AND startDate < ? AND endDate > ?
     ORDER BY startDate, id
  `).all(propertyId, id, endDate, startDate);
}

function updateReservationsKind(db, keeperId, OPERATOR_REASON, id) {
  return db.prepare(`
      UPDATE reservations
         SET kind = 'superseded', supersededAt = datetime('now'), supersededByReservationId = ?, supersededReason = ?, updatedAt = datetime('now')
       WHERE id = ? AND kind = 'reservation'
    `).run(keeperId, OPERATOR_REASON, id);
}

function findReservationsByIdAndKind(db, keeperId) {
  return db.prepare(`
      SELECT 1 FROM reservations o, reservations k
       WHERE k.id = ? AND o.kind = 'reservation' AND o.propertyId = k.propertyId AND o.id != k.id AND o.startDate < k.endDate AND o.endDate > k.startDate LIMIT 1
    `).get(keeperId);
}

function findReservationsPropertyIdStartDateEndDateById(db, keeperId) {
  return db.prepare('SELECT propertyId, startDate, endDate FROM reservations WHERE id = ?').get(keeperId);
}

function updateReservationsBookingConflictAt(db, keeperId) {
  return db.prepare("UPDATE reservations SET bookingConflictAt = NULL WHERE id = ? AND ifnull(bookingConflictAt, '') != ''").run(keeperId);
}

function insertReservationHistory(db, id, json) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)').run(id, 'superseded', json);
}

function listReservationsIdByKindAndPropertyId(db, propertyId, id, endDate, startDate) {
  return db.prepare(`
    SELECT id FROM reservations WHERE kind = 'reservation' AND propertyId = ? AND id != ? AND startDate < ? AND endDate > ?
  `).all(propertyId, id, endDate, startDate);
}

module.exports = {
  findReservationsReservationNumberById,
  prepareUpdateReservationsBookingConflictAt,
  prepareInsertReservationHistory,
  findStayPlacementById,
  listReservationsIdStartDateEndDateByKindAndPropertyId,
  updateReservationsKind,
  findReservationsByIdAndKind,
  findReservationsPropertyIdStartDateEndDateById,
  updateReservationsBookingConflictAt,
  insertReservationHistory,
  listReservationsIdByKindAndPropertyId,
};
