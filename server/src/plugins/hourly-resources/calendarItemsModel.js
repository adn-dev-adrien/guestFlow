/**
 * The hourly-resource sessions of a window, shaped for the all-logements calendar
 * (specs/planning/calendar-bath-sessions.md rules 1, 2, 5, 6).
 *
 * Two forms, one shape: the outside bookings (`resource_bookings` with no stay) and the stay sessions
 * (`resource_bookings` linked to a stay, and the `sessions` JSON of the `reservation_resources` lines of
 * a resource that shows a planning card). Held slots are not sessions yet and never appear. The screen
 * receives ready-to-render items and computes none of it: label, sublabel, `past` and `path` are said here.
 */

const sdk = require('../sdk');
const occupancyModel = require('./occupancyModel');

const { formatTimeShort } = sdk.coreModule('dateFr');

// The process runs in the accommodations' time zone (utils/serverTimezone.js): local getters are the operator's day and hour.
const pad = (n) => String(n).padStart(2, '0');
const localNow = (d) => ({ today: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, nowTime: `${pad(d.getHours())}:${pad(d.getMinutes())}` });

const clientName = (firstName, lastName, fallbacks) => (
  [firstName, lastName].filter(Boolean).join(' ') || fallbacks.find(Boolean)
);

function createCalendarItemsModel(database, { now = () => new Date() } = {}) {
  const occupancy = occupancyModel.create(database);

  function bookingRows(from, to) {
    return database.prepare(`
      SELECT rb.id, rb.reservationId, rb.resourceId, rb.date, rb.startTime, rb.endTime,
        r.name AS resourceName,
        c.firstName, c.lastName,
        sc.firstName AS stayFirstName, sc.lastName AS stayLastName,
        COALESCE(sp.name, p.name, '') AS propertyName
      FROM resource_bookings rb
      JOIN read_resources r ON r.id = rb.resourceId
      LEFT JOIN read_clients c ON c.id = rb.clientId
      LEFT JOIN read_reservations res ON res.id = rb.reservationId
      LEFT JOIN read_clients sc ON sc.id = res.clientId
      LEFT JOIN read_properties sp ON sp.id = res.propertyId
      LEFT JOIN read_properties p ON p.id = rb.propertyId
      WHERE rb.date >= ? AND rb.date <= ?
        AND (rb.reservationId IS NULL OR res.kind = 'reservation')
    `).all(from, to);
  }

  function sessionRows(from, to) {
    try {
      return database.prepare(`
        SELECT rr.reservationId, rr.resourceId, rr.sessions, r.name AS resourceName,
          c.firstName, c.lastName, COALESCE(p.name, '') AS propertyName
        FROM read_reservation_resources rr
        JOIN read_resources r ON r.id = rr.resourceId AND r.showsPlanningCard = 1
        JOIN read_reservations res ON res.id = rr.reservationId AND res.kind = 'reservation'
        LEFT JOIN read_clients c ON c.id = res.clientId
        LEFT JOIN read_properties p ON p.id = res.propertyId
        WHERE rr.sessions IS NOT NULL AND TRIM(rr.sessions) != ''
          AND res.endDate >= ? AND res.startDate <= ?
      `).all(from, to);
    } catch { return []; } // `sessions` column absent in minimal test schemas
  }

  /** `{ from, to }` inclusive ISO dates → items sorted by date then start. `path` is the admin's; the controller nulls what reception cannot open. */
  function list({ from, to }) {
    const { today, nowTime } = localNow(now());
    const isPast = (date, end) => date < today || (date === today && end <= nowTime);
    const items = [];
    const stayBookings = new Set();

    for (const row of bookingRows(from, to)) {
      const start = formatTimeShort(row.startTime) || '';
      const end = formatTimeShort(row.endTime) || '';
      if (!start || !end) continue;
      const stay = Boolean(row.reservationId);
      if (stay) stayBookings.add(`${row.reservationId}|${row.date}|${start}|${row.resourceId}`);
      items.push({
        key: `booking-${row.id}`,
        date: row.date,
        startTime: start,
        endTime: end,
        title: row.resourceName,
        label: stay
          ? ((row.firstName || row.lastName) ? clientName(row.firstName, row.lastName, ['Client']) : clientName(row.stayFirstName, row.stayLastName, ['Client']))
          : clientName(row.firstName, row.lastName, ['Client externe']),
        sublabel: stay ? row.propertyName : 'Hors séjour',
        past: isPast(row.date, end),
        path: stay ? `/reservations/${row.reservationId}` : `/passages/${row.id}`,
      });
    }

    for (const row of sessionRows(from, to)) {
      for (const session of occupancy.parseSessions(row.sessions)) {
        if (session.date < from || session.date > to) continue;
        if (stayBookings.has(`${row.reservationId}|${session.date}|${session.start}|${row.resourceId}`)) continue;
        items.push({
          key: `session-${row.reservationId}-${session.date}-${session.start}-${row.resourceId}`,
          date: session.date,
          startTime: session.start,
          endTime: session.end,
          title: row.resourceName,
          label: clientName(row.firstName, row.lastName, ['Client']),
          sublabel: row.propertyName,
          past: isPast(session.date, session.end),
          path: `/reservations/${row.reservationId}`,
        });
      }
    }

    return items.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  }

  return { list };
}

module.exports = { create: createCalendarItemsModel };
