/**
 * The home's « Événements à venir » list, assembled and ordered on the server
 * (specs/planning/dashboard-upcoming-events.md rules 4-5): the stays' departures and arrivals of the day and
 * the plugins' events (the bath outside a stay, a session placed on a stay) in one chronological list. The
 * screen renders the order it receives and draws a heading where `dayLabel` changes.
 *
 * An event is `{ key, kind: 'departure' | 'arrival' | 'session', date, time, done, place, ... }`; a plugin's
 * carries `pluginId`, `slotKey` and its `item`, a stay's carries its `reservation`.
 */

const { frenchDayLabel } = require('./upcomingArrivals');
const { daysBetween } = require('../../calendar/utils/planningDays');

// Equal hours: the guests leaving come before the ones arriving, a session on a stay last.
const KIND_ORDER = Object.freeze({ departure: 0, arrival: 1, session: 2 });
const NO_TIME = '99:99';

const timeOf = (event) => String(event.time || NO_TIME);
const byText = (a, b) => String(a || '').localeCompare(String(b || ''), 'fr');

/** Rule 4-5: date, then pending before done within a day, then hour, kind, place and key. */
function compareEvents(a, b) {
  return String(a.date).localeCompare(String(b.date))
    || Number(Boolean(a.done)) - Number(Boolean(b.done))
    || timeOf(a).localeCompare(timeOf(b))
    || (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)
    || byText(a.place, b.place)
    || byText(a.key, b.key);
}

/** « Aujourd'hui — mardi 8 décembre », « Demain — mercredi 9 décembre », then the bare day. */
function dayLabelOf(date, today) {
  const label = frenchDayLabel(date, today);
  const distance = daysBetween(today, date);
  if (distance === 0) return `Aujourd'hui — ${label}`;
  if (distance === 1) return `Demain — ${label}`;
  return label;
}

/**
 * The events in display order, each carrying its `dayLabel` as soon as one event is not today (a list of today
 * alone has no heading to draw; a list of Thursday alone must say Thursday).
 */
function arrangeDayEvents(events, today) {
  const sorted = [...events].sort(compareEvents);
  if (sorted.every((event) => event.date === today)) return sorted;
  return sorted.map((event) => ({ ...event, dayLabel: dayLabelOf(event.date, today) }));
}

const SAS_SIDES = new Set(['arrival', 'departure']);

/** A stay's departure is announced once its arrival is recorded (« Arrivé » ticked, by the SAS or by hand). */
const departureWaitsForArrival = (reservation) => !reservation.checkInDone;

/**
 * The SAS button of a stay tile (specs/planning/dashboard-events-fiche-and-sas.md rule 5): `{ side, done, lock }`, or null when the
 * SAS plugin is off. `lock` is the reception lock the reception projection already carries; null for an administrator.
 */
function staySasOf(reservation, side, { sasLive }) {
  if (!sasLive || !SAS_SIDES.has(side)) return null;
  const arrival = side === 'arrival';
  return {
    side,
    done: Boolean(arrival ? reservation.arrivalSasDoneAt : reservation.departureSasDoneAt),
    lock: (arrival ? reservation.arrivalSasLock : reservation.departureSasLock) || null,
  };
}

/** A plugin's `sas` as the collector lets it through: the exact shape, or undefined (the event itself stays). */
function validSas(sas) {
  if (!sas || typeof sas !== 'object' || !SAS_SIDES.has(sas.side) || typeof sas.done !== 'boolean') return undefined;
  if (sas.lock != null && typeof sas.lock !== 'string') return undefined;
  return { side: sas.side, done: sas.done, lock: sas.lock || null };
}

module.exports = {
  KIND_ORDER, compareEvents, dayLabelOf, arrangeDayEvents, departureWaitsForArrival, staySasOf, validSas,
};
