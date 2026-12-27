/**
 * `guest_overflow_links` (specs/guest-app/guest-app-party-and-beds.md §5, rules 36-38): the reservation of the overflow lodging created with a stay's addition, one per stay.
 * No foreign key: a deactivated plugin keeps its rows (plugin-removal-resilience rule 22).
 */

function createOverflowLinksModel(db) {
  return {
    /** → `{ reservationId, overflowReservationId }` of the stay's link, or null. */
    ofStay(reservationId) {
      return db.prepare('SELECT reservationId, overflowReservationId FROM guest_overflow_links WHERE reservationId = ?').get(Number(reservationId)) || null;
    },

    /** → the link whose linked reservation is this one (it is the overflow stay), or null. */
    ofOverflow(overflowReservationId) {
      return db.prepare('SELECT reservationId, overflowReservationId FROM guest_overflow_links WHERE overflowReservationId = ?').get(Number(overflowReservationId)) || null;
    },

    add(reservationId, overflowReservationId, now) {
      db.prepare('INSERT INTO guest_overflow_links (reservationId, overflowReservationId, createdAt) VALUES (?, ?, ?)').run(Number(reservationId), Number(overflowReservationId), now.toISOString());
    },
  };
}

module.exports = createOverflowLinksModel;
