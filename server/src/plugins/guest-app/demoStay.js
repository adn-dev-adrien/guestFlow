/**
 * The fictitious stay of a demo session (specs/guest-app/guest-app-demo-mode.md rules 5, 6). Pure: the lodging, the moment and the
 * instant come in, nothing reads a database or a clock, nothing is stored. The shape is `staysModel.byId`'s, with `id: null` and
 * `demo: true`; the window and the mode are derived by the same helpers a real stay goes through (`currentStay`), so the demo shows
 * what a real stay would show at that moment.
 */

const sdk = require('../sdk');
const {
  addDays, parisDate, resolveLink,
} = require('./currentStay');
const { resolveVisit } = require('./visitResolver');

const { computeWindow, toParisIso, wallClockToDate } = sdk.coreModule('stayWindow');

const MOMENTS = Object.freeze(['preArrival', 'stay', 'ended']);
const DEFAULT_MOMENT = 'stay';
const NIGHTS = 3;
const FIRST_NAME = 'Camille';
const LAST_NAME = 'Démo';
const ADULTS = 2;
const DEMO_GATE_CODE = '1234';

const isMoment = (value) => MOMENTS.includes(value);

/** `[startDate, endDate]` of a moment, in Europe/Paris calendar days around today. */
function datesOf(moment, now, endedDaysAgo = 1) {
  const today = parisDate(now);
  if (moment === 'preArrival') return [addDays(today, 5), addDays(today, 5 + NIGHTS)];
  if (moment === 'ended') return [addDays(today, -endedDaysAgo - NIGHTS), addDays(today, -endedDaysAgo)];
  return [addDays(today, -1), addDays(today, 2)];
}

/**
 * → the stay row (`id: null`, `demo: true`). `times` is the lodging's own `{ checkInTime, checkOutTime }` (absent: the
 * core's defaults, read by `computeWindow`).
 */
function demoStay({
  propertyId, moment, now, times = {}, endedDaysAgo = 1,
}) {
  const [startDate, endDate] = datesOf(isMoment(moment) ? moment : DEFAULT_MOMENT, now, endedDaysAgo);
  return {
    id: null,
    demo: true,
    kind: 'reservation',
    propertyId: Number(propertyId),
    platform: 'direct',
    reservationNumber: null,
    startDate,
    endDate,
    checkInTime: times.checkInTime || null,
    checkOutTime: times.checkOutTime || null,
    adults: ADULTS,
    teens: 0,
    children: 0,
    babies: 0,
    clientFirstName: FIRST_NAME,
    clientLastName: LAST_NAME,
    // No language on file: the phone's own language answers (rule 19 of the app).
    clientLanguage: null,
  };
}

/**
 * What the demo session is at `now`: `{ stay, window, mode, ended }`. The mode is the real helpers' answer for those dates; a stay
 * that is over is the lodging's visitor mode, which carries no stay (rule 3 of the app: a visitor learns nothing of a stay).
 */
function demoSession(args) {
  // « Après le départ » left yesterday; a late check-out (the window closes 2 h after it) still open at that hour leaves the day before.
  let stay = demoStay(args);
  let resolved = resolveLink(stay, args.now);
  if (args.moment === 'ended' && resolved && resolved.mode !== 'visitor') {
    stay = demoStay({ ...args, endedDaysAgo: 2 });
    resolved = resolveLink(stay, args.now);
  }
  if (!resolved) return null;
  if (resolved.mode === 'visitor') return { stay: null, window: resolved.window, mode: 'visitor', ended: Boolean(resolved.ended) };
  return { stay, window: computeWindow(stay), mode: resolved.mode, ended: false };
}

const HALF_HOUR_MS = 30 * 60 * 1000;
const HOUR_MS = 2 * HALF_HOUR_MS;
const SESSION_HOURS = 2;
const VISIT_PEOPLE = 2;
/** `preArrival`: the session starts this long after the next half hour, so its window (3 h before) opens in about an hour. */
const BEFORE_OFFSET_HOURS = 4;

/**
 * The fictitious outside bath session of a demo session on a « Mon bain » space (rules 24-25): the shape of `resourceBookingOffer.sessionOf` with `bookingId: null`, `demo: true`,
 * two hours placed around `now` on the half-hour grid (Europe/Paris). `space` is `{ resourceId, name }`; `extraHours` the hours « Prolonger » added in this demo session (rule 30).
 *
 * A session cannot cross midnight (the helpers refuse an end that does not follow its start, and a bath closes at 24:00): when the two hours would, they end at 24:00 — a `preArrival`
 * session is then shorter, a `stay` or `ended` one starts earlier — and « Prolonger » is refused by the real closing hour.
 */
function demoVisit(space, moment, now, extraHours = 0) {
  const at = now.getTime();
  const floor = Math.floor(at / HALF_HOUR_MS) * HALF_HOUR_MS;
  const next = at === floor ? at : floor + HALF_HOUR_MS;
  const kind = isMoment(moment) ? moment : DEFAULT_MOMENT;
  const duration = (SESSION_HOURS + extraHours) * HOUR_MS;
  const first = { preArrival: next + BEFORE_OFFSET_HOURS * HOUR_MS, stay: floor, ended: floor - 2 * SESSION_HOURS * HOUR_MS }[kind];

  /** The two hours from `from`, the date of the start, and the wall clocks the helpers will read back (an end past midnight reads 24:00). */
  const place = (from) => {
    const day = toParisIso(new Date(from)).slice(0, 10);
    const midnight = wallClockToDate(addDays(day, 1), '00:00').getTime();
    let start = from;
    let end = from + duration;
    if (end > midnight) {
      end = midnight;
      if (kind !== 'preArrival') start = end - duration;
    }
    const clock = (ms) => (ms === midnight ? '24:00' : toParisIso(new Date(ms)).slice(11, 16));
    return {
      day, start, end, startClock: clock(start), endClock: clock(end),
    };
  };
  // A wall clock the zone has twice (the fall-back night) reads back as its second occurrence: the session then moves an hour away from « now » until its hours are unambiguous.
  const readsBack = (p) => wallClockToDate(p.day, p.startClock).getTime() === p.start && wallClockToDate(p.day, p.endClock).getTime() === p.end;
  let placed = place(first);
  for (let shift = 1; shift <= 3 && !readsBack(placed); shift += 1) placed = place(first + (kind === 'preArrival' ? 1 : -1) * shift * HOUR_MS);
  return {
    bookingId: null,
    demo: true,
    resourceId: Number(space.resourceId),
    resourceName: space.name,
    date: placed.day,
    start: placed.startClock,
    end: placed.endClock,
    people: VISIT_PEOPLE,
    firstName: FIRST_NAME,
    clientEmail: '',
    language: 'fr',
    ignitionDoneAt: null,
    arrivedAt: kind === 'preArrival' ? null : toParisIso(new Date(placed.start)),
  };
}

/** What the demo « Mon bain » session is at `now`: `{ booking, window, mode }` (the real `resolveVisit`), or null when its hours cannot be read. */
function demoVisitSession({
  space, moment, now, extraHours = 0,
}) {
  const booking = demoVisit(space, moment, now, extraHours);
  const resolved = resolveVisit(booking, now);
  return resolved ? { booking, window: resolved.window, mode: resolved.mode } : null;
}

module.exports = {
  DEFAULT_MOMENT, DEMO_GATE_CODE, MOMENTS, demoSession, demoStay, demoVisit, demoVisitSession, isMoment,
};
