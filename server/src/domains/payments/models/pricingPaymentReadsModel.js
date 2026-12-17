/**
 * What the pricing reads of the payments (specs/tech/owner-read-views.md, rule 6): the installments, the settlements and their tenders are
 * above the pricing, so it asks through its `payments` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function installmentPaidRows(db, reservationId) {
  return db.prepare('SELECT paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(Number(reservationId));
}

function installmentPlanOf(db, reservationId) {
  return db.prepare('SELECT id, paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(reservationId);
}

function settlementReceipts(db, reservationId) {
  return db.prepare(`
      SELECT s.targetKind, s.targetKey, s.parts, COALESCE(SUM(t.amountCents), 0) AS receivedCents
        FROM payment_settlements s LEFT JOIN payment_tenders t ON t.settlementId = s.id
       WHERE s.reservationId = ?
       GROUP BY s.id ORDER BY s.id`).all(Number(reservationId));
}

function hasInternalTender(db, reservationId) {
  return db.prepare(`SELECT 1 FROM payment_tenders t JOIN payment_settlements s ON s.id = t.settlementId
      WHERE s.reservationId = ? AND t.internal = 1 LIMIT 1`).get(Number(reservationId));
}

function soldeTendersOf(db, reservationId) {
  return db.prepare(`SELECT settlementId, method, amountCents, internal, source, ref, label FROM payment_tenders
      WHERE settlementId IN (SELECT id FROM payment_settlements WHERE reservationId = ?) ORDER BY settlementId, position`).all(Number(reservationId));
}

function settlementsOf(db, reservationId) {
  return db.prepare('SELECT * FROM payment_settlements WHERE reservationId = ? ORDER BY id').all(Number(reservationId));
}

module.exports = { installmentPaidRows, installmentPlanOf, settlementReceipts, hasInternalTender, soldeTendersOf, settlementsOf };
