/**
 * Unified resource occupancy — the single answer to « what is using this resource, and when? »
 * (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.5).
 *
 * A resource is occupied by two different things, stored in two different places:
 *   - **standalone bookings** (`resource_bookings`) — the « extérieurs » a host books directly;
 *   - **guest sessions** (`reservation_resources.sessions`, JSON) — hours placed on a reservation.
 *
 * They used to be reconciled nowhere: `countConflicts` only ever looked at `resource_bookings`, so a
 * standalone booking could be created straight on top of a guest session, and the planning page
 * papered over it by merging the two lists in React. This model is the seam that fixes it once for
 * all three consumers — the planning view, the standalone-booking writes, and the arrival SAS picker.
 *
 * Every row comes back in the same shape: `{ date, start, end, kind, reservationId, bookingId }`.
 * No client identity is ever included — the SAS picker is shown with the guest standing there
 * (§3.4 rule 19), and no consumer needs it to decide whether a slot is free.
 *
 * A third kind, `hold`, is a slot another plugin holds before it reaches the planning — a guest order
 * awaiting its card payment (specs/guest-app/guest-app.md rule 35), read through `ctx.core.resourceHolds`. It blocks
 * the slot for every consumer, and no `excludeReservationId` lifts it: it is not the stay's sessions yet.
 *
 * The plugin's own holds (`resource_booking_holds`, specs/gift-vouchers/gift-voucher-campaigns.md rule 29) are read the same way, for every consumer. Only the owner of a
 * hold lifts it from its own checks, with `excludeHoldRef` — the booking that consumes the hold must not be blocked by it.
 */

const sdk = require('../sdk');
const { createHoldsModel } = require('./holdsModel');

const { formatTimeShort } = sdk.coreModule('dateFr');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// What the planning says of a slot held while its payment is on its way, in no word of the one who holds it.
const OWN_HOLD_LABEL = 'Créneau retenu, paiement en cours';

function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function createModel(database, { now = () => new Date() } = {}) {
  const ownHolds = createHoldsModel(database, { now });
  const hasColumn = (table, column) => {
    try { return database.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column); }
    catch { return false; }
  };
  const HAS_SESSIONS = hasColumn('reservation_resources', 'sessions');

  function parseSessions(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return [];
    let list;
    try { list = JSON.parse(raw); } catch { return []; }
    if (!Array.isArray(list)) return [];
    return list
      .map((s) => ({
        date: String(s?.date || '').slice(0, 10),
        start: formatTimeShort(s?.start) || '',
        end: formatTimeShort(s?.end) || '',
      }))
      .filter((s) => ISO_DATE.test(s.date) && s.start && s.end);
  }

  /** The slots the live plugins hold on `resourceId` between `from` and `to` (inclusive ISO dates). */
  function listHolds({ resourceId, from, to, excludeHoldRef = null, forReservationId = null }) {
    const rid = Number(resourceId);
    if (!rid || !ISO_DATE.test(String(from)) || !ISO_DATE.test(String(to))) return [];
    const own = ownHolds.activeIn({ resourceId: rid, from, to, excludeRef: excludeHoldRef })
      .map((h) => ({
        date: h.date, start: formatTimeShort(h.startTime) || '', end: formatTimeShort(h.endTime) || '', reservationId: null, label: OWN_HOLD_LABEL,
      }));
    return [...sdk.core.resourceHolds({ resourceId: rid, from, to }), ...own]
      .map((h) => ({
        date: String(h?.date || '').slice(0, 10),
        start: formatTimeShort(h?.start) || '',
        end: formatTimeShort(h?.end) || '',
        kind: 'hold',
        bookingId: null,
        reservationId: h?.reservationId ? Number(h.reservationId) : null,
        // The holding plugin's own words for the slot (« Commande client en attente de paiement »), else neutral.
        label: typeof h?.label === 'string' && h.label.trim() ? h.label.trim().slice(0, 80) : null,
        exemptReservationId: h?.exemptReservationId ? Number(h.exemptReservationId) : null,
      }))
      // specs/reservations/domain-privatization.md rule 11 — a hold that closes the resource to everybody but one stay lets that stay through.
      .filter((h) => !h.exemptReservationId || !forReservationId || Number(h.exemptReservationId) !== Number(forReservationId))
      .filter((h) => ISO_DATE.test(h.date) && h.date >= from && h.date <= to && h.start && h.end);
  }

  /**
   * Every occupancy of `resourceId` between `from` and `to` (inclusive ISO dates).
   *
   * `excludeReservationId` drops the booking being edited — its own hours must not block themselves,
   * exactly like `excludeBookingId` does for a standalone slot. `forReservationId` is the stay asking: the holds that exempt it (a privatization's
   * closure of the resource) do not block it — distinct from `excludeReservationId`, which drops the stay's own bookings.
   */
  function listRange({
    resourceId, from, to, excludeBookingId = null, excludeReservationId = null, excludeHoldRef = null, forReservationId = null,
  }) {
    const rid = Number(resourceId);
    if (!rid || !ISO_DATE.test(String(from)) || !ISO_DATE.test(String(to))) return [];

    const bookings = database.prepare(`
      SELECT id, date, startTime, endTime, reservationId
      FROM resource_bookings
      WHERE resourceId = ? AND date >= ? AND date <= ?
      ORDER BY date, startTime
    `).all(rid, from, to)
      .filter((b) => !excludeBookingId || Number(b.id) !== Number(excludeBookingId))
      .filter((b) => !excludeReservationId || Number(b.reservationId || 0) !== Number(excludeReservationId))
      .map((b) => ({
        date: b.date,
        start: formatTimeShort(b.startTime) || '',
        end: formatTimeShort(b.endTime) || '',
        kind: 'booking',
        bookingId: Number(b.id),
        reservationId: b.reservationId ? Number(b.reservationId) : null,
      }))
      .filter((b) => b.start && b.end);

    const holds = listHolds({
      resourceId: rid, from, to, excludeHoldRef, forReservationId,
    });
    const byTime = (a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start);
    if (!HAS_SESSIONS) return [...bookings, ...holds].sort(byTime);

    // Devis are excluded on purpose: a quote reserves no slot until it becomes a reservation, the
    // same rule the planning cards already apply.
    const sessionRows = database.prepare(`
      SELECT rr.reservationId AS reservationId, rr.sessions AS sessions
      FROM read_reservation_resources rr
      JOIN read_reservations res ON res.id = rr.reservationId
      WHERE rr.resourceId = ?
        AND res.kind = 'reservation'
        AND rr.sessions IS NOT NULL
        AND TRIM(rr.sessions) != ''
    `).all(rid);

    const sessions = [];
    for (const row of sessionRows) {
      if (excludeReservationId && Number(row.reservationId) === Number(excludeReservationId)) continue;
      for (const session of parseSessions(row.sessions)) {
        if (session.date < from || session.date > to) continue;
        sessions.push({
          date: session.date,
          start: session.start,
          end: session.end,
          kind: 'session',
          bookingId: null,
          reservationId: Number(row.reservationId),
        });
      }
    }

    return [...bookings, ...sessions, ...holds].sort(byTime);
  }

  /**
   * Occupancy over a stay, plus the day before it. The extra day is what lets the thermal model see a
   * use that ended late the previous evening and is still keeping the resource warm
   * (§3.3 rule 12, cross-midnight look-back).
   */
  function listForStay({
    resourceId, startDate, endDate, excludeReservationId = null, excludeHoldRef = null, forReservationId = null,
  }) {
    if (!ISO_DATE.test(String(startDate))) return [];
    return listRange({
      resourceId,
      from: addDays(startDate, -1),
      to: ISO_DATE.test(String(endDate)) ? endDate : startDate,
      excludeReservationId,
      excludeHoldRef,
      forReservationId,
    });
  }

  /**
   * Turnover-aware overlap count on one date — the check that decides whether a slot is bookable.
   * Same predicate as the SQL `countConflicts` has always used, now applied to bookings AND sessions.
   */
  function countConflicts({
    resourceId, date, startTime, endTime, turnover = 0, excludeBookingId = null, excludeReservationId = null, excludeHoldRef = null, forReservationId = null,
  }) {
    const buffer = Math.max(0, Number(turnover) || 0);
    const toMin = (t) => {
      const [h, m] = String(t || '').split(':').map(Number);
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const start = toMin(startTime);
    const end = toMin(endTime);
    return listRange({
      resourceId, from: date, to: date, excludeBookingId, excludeReservationId, excludeHoldRef, forReservationId,
    })
      .filter((item) => toMin(item.start) < end + buffer && toMin(item.end) + buffer > start)
      .length;
  }

  return { listRange, listForStay, listHolds, countConflicts, parseSessions };
}

module.exports = { create: createModel };
