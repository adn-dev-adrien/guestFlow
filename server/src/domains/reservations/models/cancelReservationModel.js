/**
 * SQL moved out of server/src/domains/reservations/utils/cancelReservation.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db, table) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
}

function prepareInsertRefundNettings(db) {
  return db.prepare('INSERT OR IGNORE INTO refund_nettings (avoirId, refundId) VALUES (?, ?)');
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(cancellation_compensations)').all();
}

function updateCancellationCompensationsRefundId(db, refundId, compensationId) {
  return db.prepare('UPDATE cancellation_compensations SET refundId = ? WHERE id = ?').run(refundId, compensationId);
}

function reservationsColumns(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function updateReservationsCancellationKeptCents(db, cancellationKeptCents, cancellationIndemnityCents, reservationId) {
  return db.prepare('UPDATE reservations SET cancellationKeptCents = ?, cancellationIndemnityCents = ? WHERE id = ?').run(cancellationKeptCents, cancellationIndemnityCents, reservationId);
}

module.exports = {
  findSqliteMasterByTypeAndName,
  prepareInsertRefundNettings,
  pragmaTableInfo,
  updateCancellationCompensationsRefundId,
  reservationsColumns,
  updateReservationsCancellationKeptCents,
};
