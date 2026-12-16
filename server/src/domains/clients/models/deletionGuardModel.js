/**
 * SQL moved out of server/src/domains/clients/utils/deletionGuard.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */
const { hasTermsAcceptanceIn } = require('../../settings/models/termsAcceptancePresenceModel');

function listReservationsByKindAndConvertedReservationId(db, placeholders, ...base) {
  return db.prepare(`SELECT id FROM reservations WHERE kind = 'devis' AND convertedReservationId IN (${placeholders})`).all(...base);
}

function findReservationsById(db, placeholders, ...all) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${placeholders})
      AND COALESCE(cautionReceived, 0) = 1 AND COALESCE(cautionReturned, 0) = 0 LIMIT 1`).get(...all);
}

function findSqliteMasterExistsByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function pragmaTableInfo(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all();
}

function findClientsById(db, id) {
  return db.prepare('SELECT 1 FROM clients WHERE id = ? AND COALESCE(isPassage, 0) = 1').get(id);
}

function findStandaloneSalesByClientId(db, clientId) {
  return db.prepare('SELECT 1 FROM standalone_sales WHERE clientId = ? LIMIT 1').get(clientId);
}

function findResourceBookingsByClientIdAndReservationId(db, clientId) {
  return db.prepare('SELECT 1 FROM resource_bookings WHERE clientId = ? AND reservationId IS NULL LIMIT 1').get(clientId);
}

function hasResourceBookingsTable(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'resource_bookings'").get();
}

function resourceBookingsColumns(db) {
  return db.prepare('PRAGMA table_info(resource_bookings)').all();
}

function findResourceBookingsByColumnAndPaid(db, column, invoiced, onDocument, value) {
  return db.prepare(`SELECT 1 FROM resource_bookings WHERE ${column} = ? AND (paid = 1${invoiced}${onDocument}) LIMIT 1`).get(value);
}

function listReservationsByColumn(db, column, value) {
  return db.prepare(`SELECT id FROM reservations WHERE ${column} = ?`).all(value);
}

function findReservationsPaidFlag(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks})
                  AND (depositPaid = 1 OR balancePaid = 1 OR complementPaid = 1 OR endOfStayComplementPaid = 1)`).get(...ids);
}

function findPaymentLinksPaid(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM payment_links WHERE reservationId IN (${marks}) AND (status = 'paid' OR paidAt IS NOT NULL)`).get(...ids);
}

function findPaidInstallments(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservation_installments WHERE reservationId IN (${marks}) AND paid = 1`).get(...ids);
}

function findRefunds(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservation_refunds WHERE reservationId IN (${marks})`).get(...ids);
}

function findPlatformPenalties(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservation_platform_penalties WHERE reservationId IN (${marks})`).get(...ids);
}

function findCancellationCompensations(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM cancellation_compensations WHERE reservationId IN (${marks})`).get(...ids);
}

function findReservationsSettledNotes(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks})
                  AND midStaySettledNotes IS NOT NULL AND trim(midStaySettledNotes) NOT IN ('', '[]')`).get(...ids);
}

function findCancelledReservations(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks}) AND kind = 'cancelled'`).get(...ids);
}

function findSupersededReservations(db, marks, ids) {
  return db.prepare(`SELECT 1 FROM reservations WHERE id IN (${marks}) AND kind = 'superseded'`).get(...ids);
}

function findConvertedDevisWithTermsAcceptance(db, marks, ids) {
  const converted = db.prepare(`SELECT r.id FROM reservations r WHERE r.id IN (${marks}) AND r.kind = 'devis' AND r.convertedReservationId IS NOT NULL`)
    .all(...ids).map((row) => row.id);
  return hasTermsAcceptanceIn(db, converted);
}

module.exports = {
  findReservationsPaidFlag,
  findPaymentLinksPaid,
  findPaidInstallments,
  findRefunds,
  findPlatformPenalties,
  findCancellationCompensations,
  findReservationsSettledNotes,
  findCancelledReservations,
  findSupersededReservations,
  findConvertedDevisWithTermsAcceptance,
  listReservationsByKindAndConvertedReservationId,
  findReservationsById,
  findSqliteMasterExistsByTypeAndName,
  pragmaTableInfo,
  findClientsById,
  findStandaloneSalesByClientId,
  findResourceBookingsByClientIdAndReservationId,
  hasResourceBookingsTable,
  resourceBookingsColumns,
  findResourceBookingsByColumnAndPaid,
  listReservationsByColumn,
};
