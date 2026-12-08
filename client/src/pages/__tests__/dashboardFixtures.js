// Shared fixture of the Dashboard suites (specs/planning/dashboard-upcoming-events.md §4.3): GET /api/planning/today as the server answers it —
// `events`, the stays' departures then arrivals (what the server's order gives on a day with no bath). Not a test file.
const stayEvent = (kind, reservation, today) => ({
  key: `${kind}-${reservation.cardKey || reservation.id}`,
  kind,
  date: today,
  time: kind === 'departure' ? (reservation.checkOutTime || '10:00') : (reservation.checkInTime || '15:00'),
  done: Boolean(kind === 'departure' ? reservation.checkOutDone : reservation.checkInDone),
  place: reservation.propertyName,
  reservation,
});

/** `arrivals` / `departures` are stay cards; `events` replaces them when a test needs the server's list as it is. */
export const dayLists = ({
  today, arrivals = [], departures = [], events, nextArrival = null,
} = {}) => ({
  today,
  events: events || [...departures.map((r) => stayEvent('departure', r, today)), ...arrivals.map((r) => stayEvent('arrival', r, today))],
  nextArrival,
});
