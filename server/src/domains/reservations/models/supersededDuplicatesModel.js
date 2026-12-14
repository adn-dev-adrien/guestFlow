/**
 * SQL moved out of server/src/domains/reservations/utils/supersededDuplicates.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function listReservationsByKind(db, carriesMoneySql, HIDDEN_BY_OLD_FILTER) {
  return db.prepare(`
    SELECT r.id, r.propertyId, r.startDate, r.endDate, ${carriesMoneySql} AS carriesMoney
      FROM reservations r
     WHERE r.kind = 'reservation' AND ${HIDDEN_BY_OLD_FILTER}
     ORDER BY r.id
  `).all();
}

function prepareSelectReservationsByKindAndPropertyId(db, HIDDEN_BY_OLD_FILTER) {
  return db.prepare(`
    SELECT r.id, r.startDate, r.endDate FROM reservations r
     WHERE r.kind = 'reservation' AND r.propertyId = ? AND r.id != ? AND NOT ${HIDDEN_BY_OLD_FILTER}
       AND r.startDate < ? AND r.endDate > ?
     ORDER BY r.startDate, r.id
     LIMIT 1
  `);
}

function prepareSelectReservationsByKindAndPropertyId2(db, HIDDEN_BY_OLD_FILTER) {
  return db.prepare(`
    SELECT r.id FROM reservations r
     WHERE r.kind = 'reservation' AND r.propertyId = ? AND r.id != ? AND ${HIDDEN_BY_OLD_FILTER}
       AND r.startDate < ? AND r.endDate > ?
     ORDER BY r.startDate, r.id
     LIMIT 1
  `);
}

function findReservationsReservationNumberById(db, id) {
  return db.prepare('SELECT reservationNumber FROM reservations WHERE id = ?').get(id);
}

function prepareUpdateReservationsKind(db) {
  return db.prepare(`
    UPDATE reservations
       SET kind = 'superseded', supersededAt = datetime('now'), supersededByReservationId = ?, supersededReason = ?,
           updatedAt = datetime('now')
     WHERE id = ? AND kind = 'reservation'
  `);
}

function prepareUpdateReservationsBookingConflictAt(db) {
  return db.prepare("UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND ifnull(bookingConflictAt, '') = ''");
}

function prepareInsertReservationHistory(db) {
  return db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)');
}

function findReservationsById2(db, id) {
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
  listReservationsByKind,
  prepareSelectReservationsByKindAndPropertyId,
  prepareSelectReservationsByKindAndPropertyId2,
  findReservationsReservationNumberById,
  prepareUpdateReservationsKind,
  prepareUpdateReservationsBookingConflictAt,
  prepareInsertReservationHistory,
  findReservationsById2,
  listReservationsIdStartDateEndDateByKindAndPropertyId,
  updateReservationsKind,
  findReservationsByIdAndKind,
  findReservationsPropertyIdStartDateEndDateById,
  updateReservationsBookingConflictAt,
  insertReservationHistory,
  listReservationsIdByKindAndPropertyId,
};
