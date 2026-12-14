/**
 * SQL moved out of server/src/domains/reservations/ports/stayRepository.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(reservation_options)').all();
}

function pragmaTableInfo2(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function listReservationOptionsByReservationId(db, optionColumns, id) {
  return db.prepare(`
    SELECT ${optionColumns} FROM reservation_options WHERE reservationId = ?
  `).all(id);
}

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return db.prepare(`
    SELECT id as customOptionId, description, amount, COALESCE(offered, 0) as offered,
      COALESCE(inComplement, 0) as inComplement, acompteContribTtc, soldeContribTtc
    FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge} ORDER BY sortOrder, id
  `).all(id);
}

function pragmaTableInfo3(db) {
  return db.prepare('PRAGMA table_info(reservation_resources)').all();
}

function listReservationResourcesByReservationId(db, join, ph1, id) {
  return db.prepare(`
    SELECT ${join}, quantity, COALESCE(offered, 0) as offered, COALESCE(inComplement, 0) as inComplement,
      ${ph1}
    FROM reservation_resources WHERE reservationId = ?
  `).all(id);
}

function listReservationOptionsByReservationId2(db, join, ph1, id) {
  return db.prepare(`
    SELECT ${join}, quantity, unitPrice, billedUnits, priceType, totalPrice, offered,
      COALESCE(inComplement, 0) as inComplement, acompteContribTtc, soldeContribTtc${ph1}
    FROM reservation_options WHERE reservationId = ?
  `).all(id);
}

function listReservationResourcesByReservationId2(db, join, components, id) {
  return db.prepare(`
    SELECT ${join}, quantity, unitPrice, billedUnits, priceType, totalPrice, offered,
      COALESCE(inComplement, 0) as inComplement, acompteContribTtc, soldeContribTtc${components}
    FROM reservation_resources WHERE reservationId = ?
  `).all(id);
}

function listReservationNightsByReservationId(db, id) {
  return db.prepare(`
    SELECT date, seasonLabel, pricingMode, price
    FROM reservation_nights WHERE reservationId = ? ORDER BY date
  `).all(id);
}

function findReservationsTariffSnapshotById(db, id) {
  return db.prepare('SELECT tariffSnapshot FROM reservations WHERE id = ?').get(id);
}

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_allocations'").get();
}

function listPaymentAllocationsByDocumentRefAndLineRef(db, pa0) {
  return db.prepare("SELECT lineRef, SUM(amountCents) AS cents, MAX(CASE WHEN kind = 'payment' THEN at END) AS paidAt FROM payment_allocations WHERE documentRef = ? AND lineRef IS NOT NULL GROUP BY lineRef").all(pa0);
}

function listTableByReservationId(db, pick, table, ph2, reservationId) {
  return db.prepare(`SELECT ${pick} FROM ${table} WHERE reservationId = ?${ph2}`).all(reservationId);
}

function sumReservationOptionsCents(db, id) {
  return db.prepare('SELECT COALESCE(SUM(CAST(ROUND(totalPrice * 100) AS INTEGER)), 0) AS cents FROM reservation_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0').get(id);
}

function sumReservationResourcesCents(db, id) {
  return db.prepare('SELECT COALESCE(SUM(CAST(ROUND(totalPrice * 100) AS INTEGER)), 0) AS cents FROM reservation_resources WHERE reservationId = ? AND COALESCE(offered, 0) = 0').get(id);
}

function sumReservationCustomOptionsCents(db, notDepartureCharge, id) {
  return db.prepare(`SELECT COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents FROM reservation_custom_options WHERE reservationId = ? AND COALESCE(offered, 0) = 0${notDepartureCharge}`).get(id);
}

module.exports = {
  sumReservationOptionsCents,
  sumReservationResourcesCents,
  sumReservationCustomOptionsCents,
  pragmaTableInfo,
  pragmaTableInfo2,
  findReservationsById,
  listReservationOptionsByReservationId,
  listReservationCustomOptionsByReservationId,
  pragmaTableInfo3,
  listReservationResourcesByReservationId,
  listReservationOptionsByReservationId2,
  listReservationResourcesByReservationId2,
  listReservationNightsByReservationId,
  findReservationsTariffSnapshotById,
  findSqliteMasterByTypeAndName,
  listPaymentAllocationsByDocumentRefAndLineRef,
  listTableByReservationId,
};
