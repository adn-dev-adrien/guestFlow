/**
 * SQL moved out of server/src/domains/reservations/controllers/reservationsController.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findPropertiesDefaultCautionAmountById(db, pid) {
  return db.prepare('SELECT defaultCautionAmount FROM read_properties WHERE id = ?').get(pid);
}

function findReservationsOnArrivalById(db, taxOnArrivalSql, id) {
  return db.prepare(`SELECT ${taxOnArrivalSql} AS onArrival FROM reservations r WHERE r.id = ?`).get(id);
}

function findClientsById(db, id) {
  return db.prepare('SELECT 1 FROM read_clients WHERE id = ?').get(id);
}

function findOptionsByIdAndCountsAsBedLinen(db, placeholders, ...ids) {
  return db.prepare(`SELECT 1 FROM read_options WHERE id IN (${placeholders}) AND countsAsBedLinen = 1 LIMIT 1`).get(...ids);
}

function findResourcesQuantityById(db, resourceId) {
  return db.prepare('SELECT quantity FROM read_resources WHERE id = ?').get(resourceId);
}

function findResourcesHeatUpMinutesById(db, resourceId) {
  return db.prepare('SELECT heatUpMinutes FROM read_resources WHERE id = ?').get(resourceId);
}

function findReservationsByIdAndKind(db, devisId) {
  return db.prepare("SELECT validUntil FROM reservations WHERE id = ? AND kind = 'devis'").get(devisId);
}

function findPlatforms(db, platform) {
  return db.prepare('SELECT name, commissionPercent FROM platforms WHERE lower(name) = lower(?)').get(platform);
}

function listPricingRulesByPropertyId(db, propertyId) {
  return db.prepare('SELECT * FROM read_pricing_rules WHERE propertyId = ? ORDER BY startDate').all(propertyId);
}

function findPropertiesExtraGuestPriceById(db, propertyId) {
  return db.prepare('SELECT extraGuestPrice FROM read_properties WHERE id = ?').get(propertyId);
}

function findReservationsStartDateEndDateById(db, quotedRowId) {
  return db.prepare('SELECT startDate, endDate FROM reservations WHERE id = ?').get(quotedRowId);
}

function findPropertiesExistsById(db, propertyId) {
  return db.prepare('SELECT 1 FROM read_properties WHERE id = ?').get(propertyId);
}

function findPropertiesNameById(db, id) {
  return db.prepare('SELECT name FROM read_properties WHERE id = ?').get(id);
}

function findPropertiesDepositEnabledById(db, id) {
  return db.prepare('SELECT depositEnabled FROM read_properties WHERE id = ?').get(id);
}

function listReservationOptionsByReservationId(db, id) {
  return db.prepare('SELECT optionId, propertyId, COALESCE(stayWide, 0) AS stayWide FROM reservation_options WHERE reservationId = ?').all(id);
}

function findStayRowById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function listReservationOptionsOptionIdByReservationId(db, id) {
  return db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?').all(id);
}

function findDepositFactsById(db, id) {
  return db.prepare('SELECT depositPaid, depositPaidCash, depositAmount, balanceAmount, installmentsTarget FROM reservations WHERE id = ?').get(id);
}

function findStayPlacementById(db, id) {
  return db.prepare('SELECT id, kind, propertyId, startDate, endDate, babyBeds, checkInTime, checkOutTime, blocksPreviousNight, blocksNextNight, supersededReason, supersededByReservationId FROM reservations WHERE id = ?').get(id);
}

function listReservationResourcesByReservationIdAndSessions(db, id) {
  return db.prepare("SELECT resourceId, sessions FROM reservation_resources WHERE reservationId = ? AND sessions IS NOT NULL AND TRIM(sessions) != ''").all(id);
}

module.exports = {
  findPropertiesDefaultCautionAmountById,
  findReservationsOnArrivalById,
  findClientsById,
  findOptionsByIdAndCountsAsBedLinen,
  findResourcesQuantityById,
  findResourcesHeatUpMinutesById,
  findReservationsByIdAndKind,
  findPlatforms,
  listPricingRulesByPropertyId,
  findPropertiesExtraGuestPriceById,
  findReservationsStartDateEndDateById,
  findPropertiesExistsById,
  findPropertiesNameById,
  findPropertiesDepositEnabledById,
  listReservationOptionsByReservationId,
  findStayRowById,
  listReservationOptionsOptionIdByReservationId,
  findDepositFactsById,
  findStayPlacementById,
  listReservationResourcesByReservationIdAndSessions,
};
