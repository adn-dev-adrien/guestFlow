/**
 * Service hours — when someone is on site to prepare an order or light the bath (specs/guest-app/guest-app.md rules 31,
 * 39-42). Pure: the schedule and the instant come in, nothing reads a database or a clock.
 *
 * A schedule is `{ weekly, exceptions, closures, absences }`:
 *   weekly     — `{ 0: [{ from, to }], …, 6: [...] }`, JS weekdays (0 = Sunday), `HH:MM` ranges;
 *   exceptions — `[{ date, closed, ranges }]`: that date is closed, or open on its own ranges;
 *   closures   — the all-properties establishment closures `[{ startDate, endDate }]`, nights
 *                `startDate ≤ d < endDate`: no service on those days;
 *   absences   — the operator's absences `[{ startAt, endAt }]` (specs/pricing/hourly-absences.md): the shop stays
 *                open, says from when the articles are available, and nothing is delivered or prepared inside one.
 * Every time is Europe/Paris wall clock; a range never crosses midnight.
 *
 * `unconstrained: true` — nothing is stored yet (no range, no exception, shared or of the lodging): the service
 * counts as always open, so nothing waits on hours the operator never set. Once anything is stored, a day
 * without a range is closed.
 */

const sdk = require('../sdk');

const { DEFAULT_CHECK_IN, DEFAULT_CHECK_OUT, toParisIso, wallClockToDate } = sdk.coreModule('stayWindow');

const MINUTES_PER_DAY = 1440;
const STEP_MINUTES = 30;
// How far the next opening is looked for: two weeks covers any holiday a stay can wait through.
const LOOKAHEAD_DAYS = 14;

const LABELS = Object.freeze({
  fr: Object.freeze({
    locale: 'fr-FR',
    today: 'Aujourd’hui',
    tomorrow: 'Demain',
    time: (minutes) => {
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
    },
    asap: (time) => `Dès que possible — vers ${time}`,
    resumes: (when, time) => `Le service reprend ${when ? `${when} ` : ''}à ${time} — vous pouvez commander dès maintenant pour plus tard`,
    resumesTomorrow: 'demain',
    closedUntilDeparture: 'Le service est fermé jusqu’à votre départ',
    fromArrival: (day) => `À partir de votre arrivée, le ${day}`,
    serviceClosed: 'Service fermé',
    noTimeLeft: 'Complet',
    availableFrom: (day, time) => `Vos articles seront disponibles à partir du ${day} à ${time}. Vous pouvez commander dès maintenant.`,
    shopClosed: 'La boutique est fermée jusqu’à votre départ.',
  }),
  en: Object.freeze({
    locale: 'en-GB',
    today: 'Today',
    tomorrow: 'Tomorrow',
    time: (minutes) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`,
    asap: (time) => `As soon as possible — around ${time}`,
    resumes: (when, time) => `Service resumes ${when ? `${when} ` : ''}at ${time} — you can order now for later`,
    resumesTomorrow: 'tomorrow',
    closedUntilDeparture: 'The service is closed until your departure',
    fromArrival: (day) => `From your arrival, ${day}`,
    serviceClosed: 'Service closed',
    noTimeLeft: 'Fully booked',
    availableFrom: (day, time) => `Your items will be available from ${day} at ${time}. You can order now.`,
    shopClosed: 'The shop is closed until your departure.',
  }),
});

const toMinutes = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return h * 60 + m;
};
const toTime = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const dayIndex = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000);
const dateOf = (index) => new Date(index * 86400000).toISOString().slice(0, 10);
const addDays = (date, days) => dateOf(dayIndex(date) + days);
const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** A wall-clock moment `{ date, minutes }` as absolute minutes, so two days compare. */
const absolute = ({ date, minutes }) => dayIndex(date) * MINUTES_PER_DAY + minutes;

/** The Europe/Paris wall clock of an instant: `{ date, minutes }`. */
function wallClock(instant) {
  const iso = toParisIso(instant) || '';
  return { date: iso.slice(0, 10), minutes: toMinutes(iso.slice(11, 16)) };
}

/** A stay's check-in and check-out, as wall-clock moments. */
function stayBounds(stay) {
  return {
    checkIn: { date: stay.startDate, minutes: toMinutes(stay.checkInTime || DEFAULT_CHECK_IN) },
    checkOut: { date: stay.endDate || stay.startDate, minutes: toMinutes(stay.checkOutTime || DEFAULT_CHECK_OUT) },
  };
}

const closedBy = (closures, date) => (closures || []).some((c) => String(c.startDate) <= date && date < String(c.endDate));

const momentOfText = (text) => ({ date: String(text).slice(0, 10), minutes: toMinutes(String(text).slice(11, 16)) });

/** The end of the absence holding `at` (absences that touch chain), else null. */
function absenceEnd(at, schedule) {
  const spans = (schedule.absences || []).map((a) => ({ from: momentOfText(a.startAt), to: momentOfText(a.endAt) }))
    .sort((a, b) => absolute(a.from) - absolute(b.from));
  let end = null;
  let cursor = absolute(at);
  for (const span of spans) {
    if (absolute(span.from) <= cursor && cursor < absolute(span.to)) {
      end = span.to;
      cursor = absolute(end);
    }
  }
  return end;
}

/** Rule 40 — the service ranges of a date, in minutes, sorted: closures, then the date's exception, then the week. */
function rangesOn(date, schedule) {
  if (closedBy(schedule.closures, date)) return [];
  const exception = (schedule.exceptions || []).find((e) => e.date === date);
  const ranges = exception ? (exception.closed ? [] : exception.ranges || []) : ((schedule.weekly || {})[weekdayOf(date)] || []);
  return ranges.map((r) => ({ from: toMinutes(r.from), to: toMinutes(r.to) })).sort((a, b) => a.from - b.from);
}

/** specs/guest-app/guest-app-early-late-booking.md rule 8 — when the service opens on a date: the first range's start as `HH:MM`, null when nothing is stored or the day is closed. */
function openingOn(date, schedule) {
  if (!schedule || schedule.unconstrained) return null;
  const first = rangesOn(date, schedule)[0];
  return first ? `${String(Math.floor(first.from / 60)).padStart(2, '0')}:${String(first.from % 60).padStart(2, '0')}` : null;
}

/** Whether the service is open at a wall-clock moment: a range holds it, its end excluded. */
function isOpenAt({ date, minutes }, schedule) {
  if (schedule.unconstrained) return true;
  return rangesOn(date, schedule).some((r) => r.from <= minutes && minutes < r.to);
}

/**
 * Rule 31 — `({ date, time }) → boolean`: whether someone is on site to light a cold resource at that moment,
 * the end of a range included (the one on duty lights it on leaving). The scheduler of `hourly-resources`
 * calls it with `start − heatUpMinutes`.
 */
function ignitionInHours(schedule) {
  if (schedule.unconstrained) return () => true;
  return ({ date, time }) => {
    const minutes = toMinutes(time);
    return rangesOn(date, schedule).some((r) => r.from <= minutes && minutes <= r.to);
  };
}

/** Rule 42 — the first moment the service is open from `from` on (itself when open), outside any absence, or null within the lookahead (up to `until`, a date, when that is further). */
function nextOpening(from, schedule, until = null) {
  const open = firstOpening(from, schedule, until);
  const back = open && absenceEnd(open, schedule);
  return back ? nextOpening(back, schedule, until) : open;
}

function firstOpening(from, schedule, until) {
  const lookahead = until ? Math.max(LOOKAHEAD_DAYS, dayIndex(until) - dayIndex(from.date)) : LOOKAHEAD_DAYS;
  for (let day = 0; day <= lookahead; day += 1) {
    const date = addDays(from.date, day);
    const ranges = rangesOn(date, schedule);
    const open = ranges.find((r) => (day > 0 ? true : r.to > from.minutes));
    if (open) return { date, minutes: day === 0 ? Math.max(open.from, from.minutes) : open.from };
  }
  return null;
}

const STEP_MS = STEP_MINUTES * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const instantMs = ({ date, minutes }) => wallClockToDate(date, toTime(minutes)).getTime();

/** A wall-clock moment as it is shown, with the real instant it names (ms). */
const momentAt = (ms) => ({ ...wallClock(new Date(ms)), at: ms });

/** specs/pricing/hourly-absences.md rule 13 — neither the preparation [t − lead, t] nor the delivery at t runs into an absence. */
function outsideAbsences(schedule, lead) {
  const spans = (schedule.absences || []).map((a) => ({ from: instantMs(momentOfText(a.startAt)), to: instantMs(momentOfText(a.endAt)) }));
  return (at) => spans.every((a) => at <= a.from || at - lead * MINUTE_MS >= a.to);
}

/** Rule 13 — `(date, time) → boolean`: whether a breakfast can be brought at that hour, prepared by the team or not: outside every absence. */
function breakfastServed(schedule, lead = 0) {
  const free = outsideAbsences(schedule, Math.max(0, Number(lead) || 0));
  return (date, time) => free(instantMs({ date, minutes: toMinutes(time) }));
}

/**
 * Rule 41 — the delivery times t, 30-min steps, with check-in ≤ t < check-out and [t − lead, t] after `now` (an instant)
 * inside ONE service range → `{ date, minutes, at }` in time order, `at` the real instant (ms). A delivery time has no
 * capacity. Built on real instants (audit R36-S2): on the night the clocks go back the first time is still `lead`
 * away, and on the night they go forward a wall time that does not exist (02:30) is never offered nor labelled.
 */
function deliveryTimes({ now, stay, leadMinutes, schedule }) {
  const lead = Math.max(0, Number(leadMinutes) || 0);
  const { checkIn, checkOut } = stayBounds(stay);
  const earliest = Math.max(instantMs(checkIn), now.getTime() + lead * MINUTE_MS);
  const latest = instantMs(checkOut);
  const free = outsideAbsences(schedule, lead);
  if (schedule.unconstrained) {
    // Paris is a whole number of hours from UTC: the half hours of the instants are the half hours of its wall clock.
    const list = [];
    for (let t = Math.ceil(earliest / STEP_MS) * STEP_MS; t < latest; t += STEP_MS) if (free(t)) list.push(momentAt(t));
    return list;
  }
  const times = new Map();
  const today = wallClock(now).date;
  const first = dayIndex(today) > dayIndex(checkIn.date) ? today : checkIn.date;
  for (let date = first; dayIndex(date) <= dayIndex(checkOut.date); date = addDays(date, 1)) {
    rangesOn(date, schedule).forEach((range) => {
      for (let m = Math.ceil((range.from + lead) / STEP_MINUTES) * STEP_MINUTES; m <= range.to; m += STEP_MINUTES) {
        const at = instantMs({ date, minutes: m });
        const shown = wallClock(new Date(at));
        // A wall time the clocks skip names no instant of its own: never offered.
        if (shown.date === date && shown.minutes === m && at >= earliest && at < latest && free(at)) times.set(at, { ...shown, at });
      }
    });
  }
  return [...times.keys()].sort((a, b) => a - b).map((t) => times.get(t));
}

const instantOf = (moment) => toParisIso(new Date(moment.at !== undefined ? moment.at : instantMs(moment)));

/** « ven. 13 nov. » / « Fri 13 Nov »: a date as the guest reads it, never « Aujourd'hui ». */
const dateText = (date, L) => new Intl.DateTimeFormat(L.locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
  .format(new Date(`${date}T12:00:00Z`));

/** Rule 69 — before the check-in nothing is delivered: the guest orders for the stay's own days. */
const beforeCheckIn = (now, stay) => absolute(wallClock(now)) < absolute(stayBounds(stay).checkIn);

function dayLabel(date, today, L) {
  if (date === today) return L.today;
  if (date === addDays(today, 1)) return L.tomorrow;
  return new Intl.DateTimeFormat(L.locale, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })
    .format(new Date(`${date}T12:00:00Z`));
}

/**
 * Rules 41-42, 77 — the delivery picker, ready to render: EVERY day of the stay in order (arrival day to departure day,
 * never one outside), each with the times the guest can pick — presence × the service's open hours × the lead, judged by
 * `deliveryTimes`, the only producer — or `available: false` with its reason (« Service fermé » when the service has no
 * hours that day, « Complet » when none is left). « Dès que possible » is on the first time while the service is open now
 * and the guest is in; before the check-in it is never offered (rule 69).
 */
function deliveryPicker({ now, stay, leadMinutes, schedule, lang }) {
  const L = LABELS[lang] || LABELS.fr;
  const at = wallClock(now);
  const times = deliveryTimes({ now, stay, leadMinutes, schedule });
  const { checkIn, checkOut } = stayBounds(stay);
  const days = [];
  // A day already past is no choice: the list starts at today once the stay has begun.
  for (let date = checkIn.date > at.date ? checkIn.date : at.date; dayIndex(date) <= dayIndex(checkOut.date); date = addDays(date, 1)) {
    const ofDay = times.filter((t) => t.date === date).map((t) => ({ at: instantOf(t), label: L.time(t.minutes) }));
    const closed = !schedule.unconstrained && !rangesOn(date, schedule).length;
    days.push({
      date,
      label: dayLabel(date, at.date, L),
      available: ofDay.length > 0,
      ...(ofDay.length ? {} : { reasonLabel: closed ? L.serviceClosed : L.noTimeLeft }),
      times: ofDay,
    });
  }
  // An absence between now and the first time: its label would name an hour of another moment as « as soon as possible ».
  const absentBefore = times.length > 0 && (schedule.absences || []).some((a) => instantMs(momentOfText(a.startAt)) < times[0].at && instantMs(momentOfText(a.endAt)) > now.getTime());
  const asap = times.length && !beforeCheckIn(now, stay) && isOpenAt(at, schedule) && !absentBefore ? { at: instantOf(times[0]), label: L.asap(L.time(times[0].minutes)) } : null;
  return { asap, days };
}

/**
 * specs/pricing/hourly-absences.md rule 12 — the reopening: the first moment at or after the end of the absence holding
 * `at` when the service is open (its hours, exceptions, closures, a further absence); the end itself when no hours are
 * stored. Looked for up to the check-out day `until`, however far. `undefined` outside any absence, null when none is found.
 */
function reopeningAfter(at, schedule, until) {
  const end = absenceEnd(at, schedule);
  if (!end) return undefined;
  return schedule.unconstrained ? end : nextOpening(end, schedule, until);
}

/**
 * Rule 12bis — the shop's `service` while an absence holds `now`: from when the articles are available, never a word
 * of the absence. Rule 12ter — `closed` when that is not before the check-out (or none is found): no article is sold. Null otherwise, and before a check-in the absence
 * does not reach.
 */
function absenceNotice({ now, stay, schedule, lang }) {
  const L = LABELS[lang] || LABELS.fr;
  const { checkIn, checkOut } = stayBounds(stay);
  const reopening = reopeningAfter(wallClock(now), schedule, checkOut.date);
  if (reopening === undefined) return null;
  if (beforeCheckIn(now, stay) && reopening && absolute(reopening) <= absolute(checkIn)) return null;
  if (!reopening || absolute(reopening) >= absolute(checkOut)) return { openNow: false, away: true, closed: true, bannerLabel: L.shopClosed };
  return {
    openNow: false, away: true, nextOpening: instantOf(reopening), bannerLabel: L.availableFrom(dateText(reopening.date, L), L.time(reopening.minutes)),
  };
}

/**
 * Rule 42 — the shop's `service`: open now or not, and when closed the next opening before the check-out with
 * the banner « Le service reprend demain à 8 h — vous pouvez commander dès maintenant pour plus tard ».
 */
function serviceState({ now, stay, schedule, lang }) {
  const L = LABELS[lang] || LABELS.fr;
  const at = wallClock(now);
  const away = absenceNotice({ now, stay, schedule, lang });
  if (away) return away;
  if (beforeCheckIn(now, stay)) {
    const arrivalLabel = L.fromArrival(dateText(stayBounds(stay).checkIn.date, L));
    return { openNow: false, arrivalLabel, bannerLabel: arrivalLabel };
  }
  if (isOpenAt(at, schedule)) return { openNow: true };
  const next = nextOpening(at, schedule);
  if (!next || absolute(next) >= absolute(stayBounds(stay).checkOut)) return { openNow: false, bannerLabel: L.closedUntilDeparture };
  const when = next.date === at.date ? '' : (next.date === addDays(at.date, 1) ? L.resumesTomorrow : dayLabel(next.date, at.date, L));
  return { openNow: false, nextOpening: instantOf(next), bannerLabel: L.resumes(when, L.time(next.minutes)) };
}

/**
 * Rule 73 — whether an order's delivery time lies outside the stay's dates now: before the check-in or at / after the
 * check-out. An order without a time is never outside.
 */
function outsideStay(order, stay) {
  if (!order.deliverAt || !stay || !stay.startDate) return false;
  const at = Date.parse(order.deliverAt);
  const { checkIn, checkOut } = stayBounds(stay);
  return at < instantMs(checkIn) || at >= instantMs(checkOut);
}

/**
 * Rule 35 — an order paid after its delivery time (or too close to it for the lead) moves to the next delivery time of the stay; none left → `deliverAt: null`. The seconds of the wall clock
 * are dropped, so the next time is judged against the payment's exact instant. Shared by a stay's order and a bath session's. → `{ deliverAt, moved }`.
 */
function deliveryAfterPayment({ deliverAt, leadMinutes, at, stay, schedule }) {
  if (!deliverAt) return { deliverAt: null, moved: false };
  const wanted = Date.parse(deliverAt);
  const ready = at.getTime() + Math.max(0, Number(leadMinutes) || 0) * MINUTE_MS;
  if (wanted >= ready) return { deliverAt, moved: false };
  const next = deliveryTimes({ now: at, stay, leadMinutes, schedule }).find((moment) => moment.at >= Math.max(wanted, ready));
  return { deliverAt: next ? new Date(next.at).toISOString() : null, moved: true };
}

module.exports = {
  openingOn,
  deliveryAfterPayment, deliveryPicker, deliveryTimes, ignitionInHours, nextOpening, outsideStay, rangesOn, serviceState, wallClock,
  absenceNotice, breakfastServed, reopeningAfter,
};
