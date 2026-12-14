/**
 * SQL moved out of server/src/domains/reservations/utils/staleLinksOfStay.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function findSqliteMasterByTypeAndName(db) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'payment_links'").get();
}

function findReservationsById(db, id) {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
}

function listPaymentLinksByReservationIdAndStatus(db, id) {
  return db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' AND type IN ('deposit', 'balance', 'full') ORDER BY id").all(id);
}

function listPaymentLinksByReservationIdAndStatus2(db, id) {
  return db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' AND type = 'installment-deposit' ORDER BY id").all(id);
}

function listReservationsByKindAndConvertedReservationId(db) {
  return db.prepare(`
    SELECT DISTINCT d.convertedReservationId AS id FROM reservations d
      JOIN payment_links l ON l.reservationId = d.id AND l.status = 'open'
     WHERE d.kind = 'devis' AND d.convertedReservationId IS NOT NULL
  `).all();
}

module.exports = {
  findSqliteMasterByTypeAndName,
  findReservationsById,
  listPaymentLinksByReservationIdAndStatus,
  listPaymentLinksByReservationIdAndStatus2,
  listReservationsByKindAndConvertedReservationId,
};
