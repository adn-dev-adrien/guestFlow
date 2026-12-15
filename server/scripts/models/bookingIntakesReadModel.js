/**
 * SQL moved out of server/scripts/diagnose-shared-clients.js (specs/tech/architecture-boundaries.md rule 6): the one statement that reads the
 * Booking intake plugin's own table. It lives beside the script, outside `src/`, because no core file may name that table.
 */

function listAppliedIntakesWithReservation(db) {
  return db.prepare("SELECT reservationId, resId, parsed, createdAt FROM booking_intakes WHERE status = 'applied' AND reservationId IS NOT NULL ORDER BY id").all();
}

module.exports = { listAppliedIntakesWithReservation };
