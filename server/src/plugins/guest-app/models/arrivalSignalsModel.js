/**
 * `guest_arrival_signals` (specs/guest-app/guest-app-arrival-signal.md §5): the instant a guest told the staff they had arrived, once per stay and once per outside bath booking.
 */

function createArrivalSignalsModel(db) {
  const read = (column, id) => db.prepare(`SELECT * FROM guest_arrival_signals WHERE ${column} = ?`).get(Number(id)) || null;

  return {
    ofReservation: (reservationId) => read('reservationId', reservationId),

    ofBooking: (resourceBookingId) => read('resourceBookingId', resourceBookingId),

    /** Rule 7 — insert-once: → `{ row, created }`, `row` being the first stored signal when one was already there. */
    insertOnce({ reservationId = null, resourceBookingId = null, now }) {
      const result = db.prepare('INSERT OR IGNORE INTO guest_arrival_signals (reservationId, resourceBookingId, signalledAt, createdAt) VALUES (?, ?, ?, ?)')
        .run(reservationId, resourceBookingId, now.toISOString(), now.toISOString());
      const row = reservationId === null ? this.ofBooking(resourceBookingId) : this.ofReservation(reservationId);
      return { row, created: result.changes === 1 };
    },

    /** The signals sent since `since` (ISO), newest first: what the planning chips look at. */
    since(since) {
      return db.prepare('SELECT * FROM guest_arrival_signals WHERE signalledAt >= ? ORDER BY signalledAt DESC').all(String(since));
    },
  };
}

module.exports = createArrivalSignalsModel;
