/**
 * The sessions booked outside any stay, for the dashboard's « Nouvelles réservations » card
 * (specs/planning/dashboard-ical-new-reservations.md rules 11, 13, 14). A session added to a stay (`reservationId` set) is not a new
 * reservation. Origin: `Site` when a website order (`resource_session_orders`, state `booked`) produced it, else the channel the
 * session's terms were accepted on (`site` → `Site`, `mon-bain` → `Mon bain`), else `Direct`. What paid it in advance goes in
 * `prepaid` (voucher-paid-badge rule 4), in the instrument's own words: `badgesOf(id)` → `[{ label, amountCents, text }]`.
 */

const CHANNEL_LABELS = Object.freeze({ site: 'Site', 'mon-bain': 'Mon bain' });

function createNewBookings(db, { badgesOf = () => [] } = {}) {
  function list({ since }) {
    const rows = db.prepare(`
      SELECT rb.id, rb.date, rb.startTime, rb.endTime, rb.people, rb.createdAt,
             c.firstName, c.lastName, r.name AS resourceName,
             EXISTS (SELECT 1 FROM resource_session_orders o WHERE o.bookingId = rb.id AND o.state = 'booked') AS fromSite,
             (SELECT t.channel FROM read_terms_acceptances t WHERE t.subjectType = 'outsideBooking' AND t.subjectRef = rb.id ORDER BY t.id DESC LIMIT 1) AS termsChannel
        FROM resource_bookings rb
        LEFT JOIN read_clients c   ON c.id = rb.clientId
        LEFT JOIN read_resources r ON r.id = rb.resourceId
       WHERE rb.reservationId IS NULL
         AND datetime(rb.createdAt) > datetime(?)
       ORDER BY datetime(rb.createdAt) DESC, rb.id DESC
    `).all(since);
    return rows.map((row) => {
      const client = `${String(row.firstName || '').trim()} ${String(row.lastName || '').trim()}`.trim();
      return {
        kind: 'session',
        key: `hourly-resources:${row.id}`,
        to: `/passages/${row.id}`,
        clientName: client || `#${row.id}`,
        propertyName: row.resourceName || '',
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        people: row.people == null ? null : Number(row.people),
        platformLabel: row.fromSite ? 'Site' : (CHANNEL_LABELS[row.termsChannel] || 'Direct'),
        prepaid: badgesOf(row.id),
        createdAt: row.createdAt || '',
      };
    });
  }
  return { list };
}

module.exports = { createNewBookings };
