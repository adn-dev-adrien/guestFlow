/**
 * What the payments read of the refund register and the refund obligations (specs/tech/owner-read-views.md, rule 6): both are above the
 * payments, so they ask through their `finance` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function findRefundObligationsByReservationIdAndOrigin(db, column, reservationId, status) {
  return db.prepare(`SELECT COALESCE(SUM(${column}), 0) AS cents FROM refund_obligations WHERE reservationId = ? AND origin = 'lineLowered' AND status = ?`).get(reservationId, status);
}

function listReservationRefundsByReservationIdAndMethod(db, reservationId) {
  return db.prepare("SELECT id, refundDate, method FROM reservation_refunds WHERE reservationId = ? AND method <> 'retained' ORDER BY id").all(reservationId);
}

function listReservationRefundLinesByRefundId(db, id) {
  return db.prepare("SELECT lineRef, amountTtc, amountCents FROM reservation_refund_lines WHERE refundId = ? AND COALESCE(source, 'sale') <> 'commission'").all(id);
}

module.exports = { findRefundObligationsByReservationIdAndOrigin, listReservationRefundsByReservationIdAndMethod, listReservationRefundLinesByRefundId };
