/**
 * SQL moved out of server/src/domains/reservations/utils/storedSummary.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function safeAll(db, sql, ...params) {
  try { return db.prepare(sql).all(...params); } catch { return []; }
}

function listPropertyOptionDefaultsByPropertyIdAndOffered(db, propertyId) {
  return safeAll(db, 'SELECT optionId FROM read_property_option_defaults WHERE propertyId = ? AND offered = 1', propertyId);
}

function listReservationOptionsByReservationId(db, id) {
  return safeAll(db, `
    SELECT ro.optionId, o.title, ro.quantity, ro.unitPrice, ro.billedUnits, ro.priceType, ro.totalPrice,
           COALESCE(o.showsPlanningCard, 0) AS isCard, COALESCE(o.isCancellationInsurance, 0) AS isInsurance,
           ro.offered, ro.inComplement, ro.collectAt, ro.acompteContribTtc, ro.soldeContribTtc, ro.lineId, ro.discountCents, ro.stayDiscountShareCents
      FROM reservation_options ro LEFT JOIN read_options o ON o.id = ro.optionId
     WHERE ro.reservationId = ? ORDER BY o.title COLLATE NOCASE`, id);
}

function listReservationCustomOptionsByReservationId(db, notDepartureCharge, id) {
  return safeAll(db, `
    SELECT id, lineId, description, amount, offered, inComplement, collectAt, acompteContribTtc, soldeContribTtc, discountCents, stayDiscountShareCents
      FROM reservation_custom_options WHERE reservationId = ?${notDepartureCharge} ORDER BY sortOrder, id`, id);
}

function listReservationResourcesByReservationId(db, id) {
  return safeAll(db, `
    SELECT rr.resourceId, r.name, rr.quantity, rr.unitPrice, rr.billedUnits, rr.priceType, rr.totalPrice,
           rr.offered, rr.inComplement, rr.collectAt, rr.acompteContribTtc, rr.soldeContribTtc, rr.lineId, rr.discountCents, rr.stayDiscountShareCents
      FROM reservation_resources rr LEFT JOIN read_resources r ON r.id = rr.resourceId
     WHERE rr.reservationId = ? ORDER BY r.name COLLATE NOCASE`, id);
}

function listReservationNightsByReservationId(db, id) {
  return safeAll(db, `
    SELECT date, seasonLabel, pricingMode, price FROM reservation_nights WHERE reservationId = ? ORDER BY date`, id);
}

function listPaymentSettlementsByReservationId(db, id) {
  return safeAll(db, 'SELECT s.id, t.method FROM payment_settlements s JOIN payment_tenders t ON t.settlementId = s.id WHERE s.reservationId = ? ORDER BY t.id', id);
}

function listReservationInstallmentsByReservationId(db, id) {
  return safeAll(db, 'SELECT id, number FROM reservation_installments WHERE reservationId = ?', id);
}

function listReservationOptionsByReservationIdAndPropertyId(db, id) {
  return safeAll(db, 'SELECT lineId, optionId, propertyId FROM reservation_options WHERE reservationId = ? AND propertyId IS NOT NULL ORDER BY lineId', id);
}

function listTableByReservationId(db, table, id) {
  return safeAll(db, `SELECT lineId, collectAt FROM ${table} WHERE reservationId = ?`, id);
}

module.exports = {
  listPropertyOptionDefaultsByPropertyIdAndOffered,
  listReservationOptionsByReservationId,
  listReservationCustomOptionsByReservationId,
  listReservationResourcesByReservationId,
  listReservationNightsByReservationId,
  listPaymentSettlementsByReservationId,
  listReservationInstallmentsByReservationId,
  listReservationOptionsByReservationIdAndPropertyId,
  listTableByReservationId,
};
