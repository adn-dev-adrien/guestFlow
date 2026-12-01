/**
 * The day's outside visits, as « Arrivées du jour » lists them beside the stays (specs/resources/outside-booking-fiche-page.md rules 19-21).
 *
 * `list({ date, reception })` is what the plugin declares through `ctx.dayArrivals`: a visit with no stay and no absence, on `date`, one item each with
 * `kind: 'visit'` (the client slot's row key). The reception gets the finance-free projection (no card state, no phone, no notes) and the lock of its mini SAS;
 * the core merges the items into the stays' cards and orders them by time.
 */
const { arrivalSasOf } = require('./arrivalSas');
const { departureSasOf } = require('./departureSas');

const partyLabel = (people) => (Number(people) > 0 ? `${Number(people)} pers. · Hors séjour` : 'Hors séjour');

function createDayArrivals({ bookings }) {
  function list({ date, reception = false }, now = new Date()) {
    return bookings().listPlanningEvents(date, date)
      .filter((booking) => booking.external && !booking.noShowAt && booking.date === date)
      .map((booking) => ({
        kind: 'visit',
        cardKey: `visit-${booking.id}`,
        id: booking.id,
        time: booking.startTime,
        endTime: booking.endTime,
        resourceName: booking.resourceName,
        displayName: booking.displayName,
        party: partyLabel(booking.people),
        ...arrivalSasOf(booking, reception, now),
        ...departureSasOf(booking, reception, now),
        ...(reception ? {} : { cardState: booking.cardState }),
      }));
  }
  return { list };
}

module.exports = { createDayArrivals };
