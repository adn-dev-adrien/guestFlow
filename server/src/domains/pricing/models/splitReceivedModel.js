// The statements behind utils/splitReceived.js: what each settlement of a stay received, and the amounts its buckets are stored at.

function bucketAmountsOf(db, reservationId) {
  return db.prepare('SELECT depositAmount, balanceAmount, complementAmount, endOfStayComplementAmount FROM reservations WHERE id = ?')
    .get(Number(reservationId));
}

function settlementReceipts(db, reservationId) {
  return db.prepare(`
      SELECT s.targetKind, s.targetKey, s.parts, COALESCE(SUM(t.amountCents), 0) AS receivedCents
        FROM payment_settlements s LEFT JOIN payment_tenders t ON t.settlementId = s.id
       WHERE s.reservationId = ?
       GROUP BY s.id ORDER BY s.id`).all(Number(reservationId));
}

module.exports = { bucketAmountsOf, settlementReceipts };
