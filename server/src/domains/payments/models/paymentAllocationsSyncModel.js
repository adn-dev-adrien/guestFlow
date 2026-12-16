/**
 * SQL moved out of server/src/domains/payments/utils/paymentAllocationsSync.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function createTablePaymentAllocationsDirty(db) {
  return db.exec('CREATE TABLE IF NOT EXISTS payment_allocations_dirty (reservationId INTEGER PRIMARY KEY)');
}

function createTriggerTrgAllocDirtyStayUpdated(db, watched) {
  return db.exec(`CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_stay_updated AFTER UPDATE OF ${watched} ON reservations
      BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (NEW.id); END`);
}

function createTriggerTrgAllocDirty(db, table, event, event2, row, column) {
  return db.exec(`CREATE TRIGGER IF NOT EXISTS trg_alloc_dirty_${table}_${event} AFTER ${event2} ON ${table}
        BEGIN INSERT OR IGNORE INTO payment_allocations_dirty (reservationId) VALUES (${row}.${column}); END`);
}

function listReservationOptionsByReservationId(db, id) {
  return db.prepare('SELECT lineId, optionId, acompteContribTtc, soldeContribTtc, COALESCE(offered, 0) AS offered FROM read_reservation_options WHERE reservationId = ?').all(id);
}

function listReservationResourcesByReservationId(db, id) {
  return db.prepare('SELECT lineId, resourceId, acompteContribTtc, soldeContribTtc, COALESCE(offered, 0) AS offered FROM read_reservation_resources WHERE reservationId = ?').all(id);
}

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return db.prepare(`SELECT lineId, description, acompteContribTtc, soldeContribTtc FROM read_reservation_custom_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0${notDepartureCharge}`).all(id);
}

function listReservationStayLinesByReservationId(db, id) {
  return db.prepare('SELECT id, kind FROM read_reservation_stay_lines WHERE reservationId = ?').all(id);
}

function listReservationInstallmentsByReservationId(db, id) {
  return db.prepare('SELECT id, paid, paidDate, amountCents, paidSplit FROM reservation_installments WHERE reservationId = ?').all(id);
}

function listPaymentSettlementsByReservationId(db, id) {
  return db.prepare('SELECT * FROM payment_settlements WHERE reservationId = ?').all(id);
}

function listPaymentTendersBySettlementId(db, id) {
  return db.prepare('SELECT amountCents, internal FROM payment_tenders WHERE settlementId = ?').all(id);
}

function listReservationRefundsByReservationIdAndMethod(db, reservationId) {
  return db.prepare("SELECT id, refundDate, method FROM reservation_refunds WHERE reservationId = ? AND method <> 'retained' ORDER BY id").all(reservationId);
}

function listReservationRefundLinesByRefundId(db, id) {
  return db.prepare("SELECT lineRef, amountTtc, amountCents FROM reservation_refund_lines WHERE refundId = ? AND COALESCE(source, 'sale') <> 'commission'").all(id);
}

function listReservationOptionsLineIdOptionIdByReservationId(db, reservationId) {
  return db.prepare('SELECT lineId, optionId FROM read_reservation_options WHERE reservationId = ?').all(reservationId);
}

function listReservationResourcesLineIdResourceIdByReservationId(db, reservationId) {
  return db.prepare('SELECT lineId, resourceId FROM read_reservation_resources WHERE reservationId = ?').all(reservationId);
}

function listReservationCustomOptionsLineIdDescriptionByReservationId(db, notDepartureCharge, reservationId) {
  return db.prepare(`SELECT lineId, description FROM read_reservation_custom_options WHERE reservationId = ?${notDepartureCharge}`).all(reservationId);
}

function listPaymentAllocationsByDocumentRefAndKind(db, documentRef, kind) {
  return db.prepare('SELECT * FROM payment_allocations WHERE documentRef = ? AND kind = ?').all(documentRef, kind);
}

function prepareUpdatePaymentAllocationsAmountCents(db) {
  return db.prepare('UPDATE payment_allocations SET amountCents = ?, at = ?, books = ? WHERE id = ?');
}

function prepareDeletePaymentAllocationsById(db) {
  return db.prepare('DELETE FROM payment_allocations WHERE id = ?');
}

function prepareInsertPaymentAllocations(db) {
  return db.prepare(`INSERT INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at, refundId, books, origin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live')`);
}

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id);
}

function deletePaymentAllocationsDirtyByReservationId(db, id) {
  return db.prepare('DELETE FROM payment_allocations_dirty WHERE reservationId = ?').run(id);
}

function listPaymentAllocationsDirty(db) {
  return db.prepare('SELECT reservationId FROM payment_allocations_dirty').all();
}

function listPaymentAllocationsDirtyByReservationId(db, reservationId) {
  return db.prepare('SELECT reservationId FROM payment_allocations_dirty WHERE reservationId = ?').all(reservationId);
}

function listStaysOfAllocations(db) {
  return db.prepare("SELECT * FROM read_reservations WHERE kind IN ('reservation', 'cancelled')").all();
}

function prepareFindPaymentAllocationOfStay(db) {
  return db.prepare("SELECT 1 FROM payment_allocations WHERE documentRef = ? AND paymentRef = ? AND kind = 'payment' LIMIT 1");
}

function prepareInsertBackfilledPaymentAllocation(db) {
  return db.prepare(`INSERT OR IGNORE INTO payment_allocations (paymentRef, documentRef, lineRef, amountCents, kind, at, refundId, books, origin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'backfill')`);
}

module.exports = {
  listStaysOfAllocations,
  prepareFindPaymentAllocationOfStay,
  prepareInsertBackfilledPaymentAllocation,
  findSqliteMasterByTypeAndName,
  pragmaTableInfo,
  createTablePaymentAllocationsDirty,
  createTriggerTrgAllocDirtyStayUpdated,
  createTriggerTrgAllocDirty,
  listReservationOptionsByReservationId,
  listReservationResourcesByReservationId,
  listReservationCustomOptionsByReservationId,
  listReservationStayLinesByReservationId,
  listReservationInstallmentsByReservationId,
  listPaymentSettlementsByReservationId,
  listPaymentTendersBySettlementId,
  listReservationRefundsByReservationIdAndMethod,
  listReservationRefundLinesByRefundId,
  listReservationOptionsLineIdOptionIdByReservationId,
  listReservationResourcesLineIdResourceIdByReservationId,
  listReservationCustomOptionsLineIdDescriptionByReservationId,
  listPaymentAllocationsByDocumentRefAndKind,
  prepareUpdatePaymentAllocationsAmountCents,
  prepareDeletePaymentAllocationsById,
  prepareInsertPaymentAllocations,
  findReservationsById,
  deletePaymentAllocationsDirtyByReservationId,
  listPaymentAllocationsDirty,
  listPaymentAllocationsDirtyByReservationId,
};
