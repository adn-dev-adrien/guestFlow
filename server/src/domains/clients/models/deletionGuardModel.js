/**
 * SQL moved out of server/src/domains/clients/utils/deletionGuard.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */
const { hasTermsAcceptanceIn } = require('../../settings/models/termsAcceptancePresenceModel');
const clientStays = require('../ports/clientStays');

// The statements that read the stays and their compensations moved into the reservations domain, above the clients (the owner-read-views spec, rule 6).
const {
  listReservationsByKindAndConvertedReservationId, findReservationsById, listReservationsByColumn, findReservationsPaidFlag,
  findCancellationCompensations, findReservationsSettledNotes, findCancelledReservations, findSupersededReservations,
} = clientStays;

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

function findConvertedDevisWithTermsAcceptance(db, marks, ids) {
  const converted = clientStays.listConvertedDevisAmong(db, marks, ids);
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
