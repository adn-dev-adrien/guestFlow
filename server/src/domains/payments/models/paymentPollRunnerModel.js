/**
 * SQL moved out of server/src/domains/payments/utils/paymentPollRunner.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findReservationsById(db, reservationId) {
  return db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(reservationId);
}

function findPaymentLinksByReservationIdAndType(db, join, ...args) {
  return db.prepare(`SELECT 1 FROM payment_links WHERE reservationId IN (${join}) AND type IN ('balance', 'full') AND status = 'paid' AND id <> ? LIMIT 1`).get(...args);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(payment_links)').all();
}

function findPaymentLinksBasketJsonById(db, id) {
  return db.prepare('SELECT basketJson FROM payment_links WHERE id = ?').get(id);
}

function findPaymentLinksProviderPaymentIdPaidAtById(db, id) {
  return db.prepare('SELECT providerPaymentId, paidAt FROM payment_links WHERE id = ?').get(id);
}

function updatePaymentLinksBasketJson(db, json, id) {
  return db.prepare('UPDATE payment_links SET basketJson = ? WHERE id = ?').run(json, id);
}

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'establishment_closures'").get();
}

function reservationsColumns(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function listPaymentLinksByReservationIdAndType(db, join, ...args) {
  return db.prepare(`SELECT type, amountCents FROM payment_links WHERE reservationId IN (${join}) AND type IN ('deposit', 'full') AND status = 'paid' AND id <> ?`).all(...args);
}

function findReservationsDepositPaidBalancePaidById(db, id) {
  return db.prepare('SELECT depositPaid, balancePaid FROM read_reservations WHERE id = ?').get(id);
}

function findReservationsExistsById(db, id) {
  return db.prepare('SELECT 1 FROM read_reservations WHERE id = ?').get(id);
}

module.exports = {
  findReservationsById,
  findPaymentLinksByReservationIdAndType,
  pragmaTableInfo,
  findPaymentLinksBasketJsonById,
  findPaymentLinksProviderPaymentIdPaidAtById,
  updatePaymentLinksBasketJson,
  findSqliteMasterByTypeAndName,
  reservationsColumns,
  listPaymentLinksByReservationIdAndType,
  findReservationsDepositPaidBalancePaidById,
  findReservationsExistsById,
};
