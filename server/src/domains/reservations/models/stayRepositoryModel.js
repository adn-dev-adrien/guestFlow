/**
 * SQL moved out of server/src/domains/reservations/ports/stayRepository.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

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

function listReservationResourcesByReservationId(db, id) {
  return db.prepare(`
    SELECT lineId, resourceId, quantity, COALESCE(offered, 0) as offered, COALESCE(inComplement, 0) as inComplement,
      sessions
    FROM reservation_resources WHERE reservationId = ?
  `).all(id);
}

function listOptionLineMoneyByStay(db, id) {
  return db.prepare(`
    SELECT lineId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered,
      COALESCE(inComplement, 0) as inComplement, acompteContribTtc, soldeContribTtc, allowanceUsed,
      insurancePremiumCents, insuranceMarginVatRate
    FROM reservation_options WHERE reservationId = ?
  `).all(id);
}

function listResourceLineMoneyByStay(db, id) {
  return db.prepare(`
    SELECT lineId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered,
      COALESCE(inComplement, 0) as inComplement, acompteContribTtc, soldeContribTtc, components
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

function listPaymentAllocationsByDocumentRefAndLineRef(db, pa0) {
  return require('../ports/payments').listPaymentAllocationsByDocumentRefAndLineRef(db, pa0);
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
  findReservationsById,
  listReservationOptionsByReservationId,
  listReservationCustomOptionsByReservationId,
  listReservationResourcesByReservationId,
  listOptionLineMoneyByStay,
  listResourceLineMoneyByStay,
  listReservationNightsByReservationId,
  findReservationsTariffSnapshotById,
  listPaymentAllocationsByDocumentRefAndLineRef,
  listTableByReservationId,
};
