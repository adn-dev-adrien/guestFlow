// The reservation writes of the prepaid receipts (finance/models/prepaidReceipts.js).

function addUpdateHistory(database, reservationId, change) {
  database.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, ?, ?)')
    .run(Number(reservationId), 'update', JSON.stringify([change]));
}

function flagBookingConflict(database, at, stayId) {
  database.prepare('UPDATE reservations SET bookingConflictAt = ? WHERE id = ? AND bookingConflictAt IS NULL').run(at, Number(stayId));
}

function resetDepositOverride(database, stayId) {
  database.prepare('UPDATE reservations SET depositAmountOverride = depositAmount WHERE id = ? AND depositAmount > 0').run(Number(stayId));
}

function clearPaidBucket(database, flag, date, stayId) {
  database.prepare(`UPDATE reservations SET ${flag} = 0, ${date} = NULL, updatedAt = datetime('now') WHERE id = ?`).run(Number(stayId));
}

module.exports = { addUpdateHistory, flagBookingConflict, resetDepositOverride, clearPaidBucket };
