/**
 * What the pricing reads of the refund register (specs/tech/owner-read-views.md, rule 6): the tourist-tax journal sums the refund lines, which
 * are above the pricing, so it asks through its `finance` port, wired by `db/bootstrap.js`. Same statement text as before the move;
 * `absorbedSql`, `scopeFragment` and `totalFragment` are the fragments `pricing/utils/touristTaxFall.js` builds from the register's scope.
 */

function refundLinesFreeingNights(db, absorbedSql, scopeFragment, reservationId) {
  return db.prepare(`SELECT COALESCE(rl.quantity, 0) AS quantity, rl.amountTtc AS amountTtc, ${absorbedSql} AS absorbed
        FROM reservation_refund_lines rl JOIN reservation_refunds rf ON rf.id = rl.refundId
       WHERE rf.reservationId = ? AND rl.lineKey = 'touristTax' AND ${scopeFragment}`).all(Number(reservationId));
}

function refundLinesTotal(db, totalFragment, reservationId) {
  return db.prepare(`SELECT ${totalFragment} AS total`).get(reservationId);
}

module.exports = { refundLinesFreeingNights, refundLinesTotal };
