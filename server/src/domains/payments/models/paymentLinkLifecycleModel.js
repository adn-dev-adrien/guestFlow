/**
 * SQL moved out of server/src/domains/payments/utils/paymentLinkLifecycle.js (specs/tech/architecture-boundaries.md rule 6): one function per statement, same text.
 */

function prepareUpdatePaymentLinksStatus(db) {
  return db.prepare(`
    UPDATE payment_links
       SET status = 'cancelled', cancelReason = ?,
           remoteCancelPendingAt = CASE WHEN providerLinkId IS NULL OR providerLinkId = '' THEN NULL ELSE ? END
     WHERE id = ? AND status = 'open'
  `);
}

function pragmaTableInfo(db) {
  return db.prepare('PRAGMA table_info(payment_links)').all();
}

function listPaymentLinksByStatusAndId(db, ofSale, ORPHAN, SUPERSEDED) {
  return db.prepare(`
    SELECT l.id,
           CASE WHEN r.id IS NULL THEN ? WHEN r.kind = 'superseded' OR c.kind = 'superseded' THEN ? END AS reason
      FROM payment_links l
      LEFT JOIN read_reservations r ON r.id = l.reservationId
      LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
     WHERE l.status = 'open'${ofSale} AND (r.id IS NULL OR r.kind IN ('cancelled', 'superseded') OR c.kind IN ('cancelled', 'superseded'))
     ORDER BY l.id
  `).all(ORPHAN, SUPERSEDED);
}

function findSqliteMasterByTypeAndName(db, name) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function findPaymentLinksById(db, id) {
  return db.prepare('SELECT * FROM payment_links WHERE id = ?').get(id);
}

function listPaymentLinksByReservationIdAndStatus(db, reservationId) {
  return db.prepare("SELECT id FROM payment_links WHERE reservationId = ? AND status = 'open' ORDER BY id").all(reservationId);
}

function reservationsColumns(db) {
  return db.prepare('PRAGMA table_info(reservations)').all();
}

function listPaymentLinksByStatus(db, ph0, ...prest0) {
  return db.prepare(`
    SELECT l.id AS linkId, r.id AS rowId
      FROM payment_links l
      JOIN read_reservations r ON r.id = l.reservationId
      LEFT JOIN read_reservations c ON c.id = r.convertedReservationId
     WHERE l.status = 'open' AND COALESCE(c.kind, r.kind) IN ('devis', 'reservation')
       ${ph0}
     ORDER BY l.id
  `).all(...prest0);
}

function prepareUpdatePaymentLinksTakenByReservationId(db) {
  return db.prepare('UPDATE payment_links SET takenByReservationId = ?, withdrawnAt = ? WHERE id = ?');
}

function findReservationsById(db, id) {
  return db.prepare('SELECT reservationNumber FROM read_reservations WHERE id = ?').get(id);
}

function runArrivedSql(db, ARRIVED_SQL, ...args) {
  return db.prepare(`${ARRIVED_SQL} ORDER BY l.id`).all(...args);
}

function findArrivedLinkById(db, ARRIVED_SQL, ...args) {
  return db.prepare(`${ARRIVED_SQL} AND l.id = ?`).get(...args);
}

function listPaymentLinksByStatusAndCancelReason(db, DATES_TAKEN) {
  return db.prepare(`
    SELECT id, lastLookAt FROM payment_links
     WHERE (status = 'expired' OR (status = 'cancelled' AND cancelReason = ?)) AND lastLookAt IS NOT NULL ORDER BY id
  `).all(DATES_TAKEN);
}

module.exports = {
  prepareUpdatePaymentLinksStatus,
  pragmaTableInfo,
  listPaymentLinksByStatusAndId,
  findSqliteMasterByTypeAndName,
  findPaymentLinksById,
  listPaymentLinksByReservationIdAndStatus,
  reservationsColumns,
  listPaymentLinksByStatus,
  prepareUpdatePaymentLinksTakenByReservationId,
  findReservationsById,
  runArrivedSql,
  findArrivedLinkById,
  listPaymentLinksByStatusAndCancelReason,
};
