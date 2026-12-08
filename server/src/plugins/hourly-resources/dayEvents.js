/**
 * What the bath brings to the home's « Événements à venir » (specs/planning/dashboard-upcoming-events.md rules 3, 6-7, 9-10).
 *
 * `list({ from, to, reception })` is what the plugin declares through `ctx.dayEvents`, for `[from, to]` (inclusive):
 * - an outside booking (no stay, not marked absent) gives TWO events, like a stay: « Arrivée » at `startTime` on its date (done when its
 *   arrival SAS is) and « Départ » at `endTime` (done when its departure SAS is), on the next day when the session runs past midnight
 *   (`endTime <= startTime`, as `departureSas.endPassed` reads it) — `item` is the booking as the tile reads it;
 * - a session placed on a stay (`reservation_resources.sessions`) gives ONE event « Séance » at its start, placed at the stay's
 *   property, done when the session is ticked.
 * The reception gets the booking through the planning whitelist (`toReceptionPlanningEvent`) minus the payment state: no price, no paid
 * status, no phone. The core orders the events and renders them; it never reads `resource_bookings`.
 */
const sdk = require('../sdk');
const { arrivalSasOf } = require('./arrivalSas');
const { departureSasOf } = require('./departureSas');

const { toReceptionPlanningEvent } = sdk.coreModule('receptionView');

const SLOT_KEY = 'bath';
const addDay = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
const dayBefore = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
const endDateOf = (booking) => (booking.startTime && booking.endTime && booking.endTime <= booking.startTime ? addDay(booking.date) : booking.date);
const partyLabel = (people) => (Number(people) > 0 ? `${Number(people)} pers. · Hors séjour` : 'Hors séjour');

function createDayEvents({ bookings, planningCards }) {
  function bookingItem(booking, reception, now) {
    const full = {
      id: booking.id,
      resourceName: booking.resourceName,
      displayName: booking.displayName,
      startTime: booking.startTime,
      endTime: booking.endTime,
      cardState: booking.cardState,
      ...arrivalSasOf(booking, reception, now),
      ...departureSasOf(booking, reception, now),
    };
    if (!reception) return { ...full, party: partyLabel(booking.people) };
    const { cardState, ...projected } = toReceptionPlanningEvent(full);
    return { ...projected, party: partyLabel(booking.people) };
  }

  function bookingEvents({ from, to, reception }, now) {
    // The day before `from` too: a session started then may end past midnight, on `from`.
    const inWindow = (event) => event.date >= from && event.date <= to;
    return bookings().listPlanningEvents(dayBefore(from), to)
      .filter((booking) => booking.external && !booking.noShowAt)
      .flatMap((booking) => {
        const item = bookingItem(booking, reception, now);
        const base = { place: booking.resourceName, slotKey: SLOT_KEY, item };
        return [
          { ...base, date: booking.date, key: `booking-${booking.id}-arrival`, kind: 'arrival', time: booking.startTime, done: item.arrivalSasDone },
          { ...base, date: endDateOf(booking), key: `booking-${booking.id}-departure`, kind: 'departure', time: booking.endTime, done: item.departureSasDone },
        ];
      })
      .filter(inWindow);
  }

  function sessionEvents({ from, to }) {
    const days = planningCards().cardsInRange({ from, to });
    return Object.values(days)
      .flatMap((day) => day.items)
      .filter((card) => card.kind === 'session')
      .map((card) => ({
        key: `session-${card.reservationId}-${card.lineId == null ? 0 : card.lineId}-${card.date}-${card.start}`,
        kind: 'session',
        date: card.date,
        time: card.start,
        done: Boolean(card.done),
        place: card.propertyName,
        slotKey: SLOT_KEY,
        item: {
          reservationId: card.reservationId, resourceName: card.name, displayName: card.clientName, propertyName: card.propertyName, start: card.start, end: card.end,
        },
      }));
  }

  function list({ from, to, reception = false }, now = new Date()) {
    return [...bookingEvents({ from, to, reception }, now), ...sessionEvents({ from, to })];
  }
  return { list };
}

module.exports = { createDayEvents };
