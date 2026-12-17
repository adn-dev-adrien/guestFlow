/**
 * What the reservations read of the refund obligations (specs/tech/owner-read-views.md, rule 6): they are above the reservations, so the
 * reservations ask through their `finance` port, wired by `db/bootstrap.js`. Same statement text as before the move.
 */

function sumOpenLoweredObligations(db, reservationId) {
  return db.prepare("SELECT COALESCE(SUM(amountCents), 0) AS cents FROM refund_obligations WHERE reservationId = ? AND origin = 'lineLowered' AND status = 'open'")
    .get(Number(reservationId));
}

module.exports = { sumOpenLoweredObligations };
