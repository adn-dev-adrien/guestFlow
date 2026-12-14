// The reservation writes of the iCal feeds (import sync, date drift, cancellation). The calendar domain owns the
// feed logic and the transaction; the statements on the reservations tables live here (specs/tech/architecture-boundaries.md rule 5).
// Each factory returns a prepared statement bound to the handle the caller passes, so the caller keeps its own
// transaction and preparation timing.

function backfillOriginalSummary(database) {
  return database.prepare(`
          UPDATE reservations SET icalOriginalSummary = ?
          WHERE id = ? AND ifnull(icalOriginalSummary, '') = ''
        `);
}

function markReservationUid(database) {
  return database.prepare(`
          UPDATE reservations
          SET sourceIcalEventUid = ?, updatedAt = datetime('now')
          WHERE id = ? AND ifnull(sourceIcalEventUid, '') != ?
        `);
}

function insertImported(database) {
  return database.prepare(`
          INSERT INTO reservations (
            propertyId, clientId, startDate, endDate, adults, children, teens, babies,
            singleBeds, doubleBeds, babyBeds, checkInTime, checkOutTime,
            platform, totalPrice, discountPercent, finalPrice,
            depositAmount, depositDueDate, depositPaid,
            balanceAmount, balanceDueDate, balancePaid,
            sourceType, sourcePlatformKey, sourceIcalSourceId, sourceIcalEventUid, icalSyncLocked,
            notes, cautionAmount, icalOriginalSummary
          ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, NULL, NULL, NULL, ?, ?, ?, 0, 0, 0, 0, NULL, 0, 0, ?, 0, 'ical', ?, ?, ?, 0, ?, ?, ?)
        `);
}

function insertOption(database, hasFollowsColumn) {
  return database.prepare(`
            INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered${hasFollowsColumn ? ', countFollowsParty' : ''})
            VALUES (?, ?, ?, ?, ?, ?, ?, ?${hasFollowsColumn ? ', ?' : ''})
          `);
}

function updateOptionAmount(database, optionRowsHaveLineId) {
  return database.prepare(`
            UPDATE reservation_options SET quantity = ?, unitPrice = ?, billedUnits = ?, totalPrice = ?
            WHERE ${optionRowsHaveLineId ? 'lineId = ?' : 'reservationId = ? AND optionId = ?'}
          `);
}

function updateImported(database) {
  return database.prepare(`
          UPDATE reservations
          SET startDate = ?, endDate = ?, adults = ?, checkInTime = ?, checkOutTime = ?, platform = ?, sourceIcalEventUid = ?,
              balanceDueDate = ?, updatedAt = datetime('now')
          WHERE id = ?
        `);
}

function moveSource(database) {
  return database.prepare(`
              UPDATE reservations
              SET sourceIcalSourceId = ?, sourcePlatformKey = ?, sourceIcalEventUid = ?, updatedAt = datetime('now')
              WHERE id = ?
            `);
}

function markConflict(database) {
  return database.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ?');
}

function clearConflict(database) {
  return database.prepare('UPDATE reservations SET bookingConflictAt = NULL WHERE id = ?');
}

function addHistory(database, reservationId, eventType, changes) {
  database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
    .run(reservationId, eventType, JSON.stringify(changes || []));
}

function insertDeleteHistory(database) {
  return database.prepare(`
    INSERT INTO reservation_history (reservationId, eventType, changedFields)
    VALUES (?, 'delete', ?)
  `);
}

function insertUpdateHistory(database) {
  return database.prepare(`
    INSERT INTO reservation_history (reservationId, eventType, changedFields)
    VALUES (?, 'update', ?)
  `);
}

function deleteById(database) {
  return database.prepare('DELETE FROM reservations WHERE id = ?');
}

function narrowDateUpdate(database) {
  return database.prepare(`
    UPDATE reservations
       SET startDate = ?, endDate = ?, updatedAt = datetime('now')
     WHERE id = ?
  `);
}

function setBalanceDueDate(database, deadline, reservationId) {
  database.prepare('UPDATE reservations SET balanceDueDate = ? WHERE id = ?').run(deadline, reservationId);
}

function flagBookingConflict(database, at, reservationId) {
  database.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND bookingConflictAt IS NULL').run(at, reservationId);
}

function clearBookingConflict(database, reservationId) {
  database.prepare('UPDATE reservations SET bookingConflictAt = NULL WHERE id = ?').run(reservationId);
}

function relinkClientStatement(db) {
  return db.prepare("UPDATE reservations SET clientId = ?, updatedAt = datetime('now') WHERE id = ?");
}

function insertClientChangeHistory(db) {
  return db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'update', ?)");
}

module.exports = {
  relinkClientStatement, insertClientChangeHistory,
  backfillOriginalSummary, markReservationUid, insertImported, insertOption, updateOptionAmount, updateImported, moveSource,
  markConflict, clearConflict, addHistory, insertDeleteHistory, insertUpdateHistory, deleteById, narrowDateUpdate,
  setBalanceDueDate, flagBookingConflict, clearBookingConflict,
};
