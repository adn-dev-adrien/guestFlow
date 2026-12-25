/**
 * Pure rules of an operator absence (specs/pricing/hourly-absences.md rule 1): the shape of its moments, the
 * French refusals and the period as the list prints it. Every moment is a Europe/Paris wall clock.
 */

const { isRealIsoDay, dateWindowMessage } = require('../../../shared/stayDates');

const MOMENT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

const MESSAGES = Object.freeze({
  missing: 'La date et l’heure de début et de fin sont obligatoires.',
  invalid: 'Date ou heure invalide.',
  reversed: 'La fin doit être après le début.',
  past: 'La fin doit être dans le futur.',
});

const isMoment = (value) => typeof value === 'string' && MOMENT.test(value) && isRealIsoDay(value.slice(0, 10));

/** The refusal of a range, or null. `stored`: the absence being edited — its own untouched times are not judged again (a past one may be renamed). */
function rangeRefusal(startAt, endAt, { now, stored = null } = {}) {
  if (!startAt || !endAt) return MESSAGES.missing;
  if (!isMoment(startAt) || !isMoment(endAt)) return MESSAGES.invalid;
  if (startAt >= endAt) return MESSAGES.reversed;
  const unchanged = Boolean(stored) && stored.startAt === startAt && stored.endAt === endAt;
  if (unchanged) return null;
  if (endAt <= now) return MESSAGES.past;
  return dateWindowMessage(startAt.slice(0, 10), now.slice(0, 10)) || dateWindowMessage(endAt.slice(0, 10), now.slice(0, 10)) || null;
}

const dayText = (day, withYear) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}),
}).format(new Date(`${day}T12:00:00Z`));

const hourText = (moment) => {
  const h = Number(moment.slice(11, 13));
  const m = moment.slice(14, 16);
  return m === '00' ? `${h} h` : `${h} h ${m}`;
};

/** « ven. 25 déc. 18 h → 23 h », the end's day said when it differs; the year only when it is not the present one. */
function periodLabel({ startAt, endAt }, today) {
  const year = String(today || '').slice(0, 4);
  const startDay = startAt.slice(0, 10);
  const endDay = endAt.slice(0, 10);
  const day = (d) => dayText(d, d.slice(0, 4) !== year);
  const end = startDay === endDay ? hourText(endAt) : `${day(endDay)} ${hourText(endAt)}`;
  return `${day(startDay)} ${hourText(startAt)} → ${end}`;
}

/** `past` once it is over, `current` while it holds `at`, else `upcoming`. `at`: `YYYY-MM-DDTHH:MM`, Paris. */
function absenceStatus({ startAt, endAt }, at) {
  if (endAt <= at) return 'past';
  return startAt <= at ? 'current' : 'upcoming';
}

const MOMENT_MS = (moment) => Date.parse(`${moment}:00Z`);

/** « durée 11 h », « durée 2 h 30 » under a day, « durée 6,5 jours » above (the word keeps it from reading as an hour of the period). */
function durationLabel({ startAt, endAt }) {
  const minutes = Math.round((MOMENT_MS(endAt) - MOMENT_MS(startAt)) / 60000);
  if (minutes < 1440) {
    const m = minutes % 60;
    return `durée ${Math.floor(minutes / 60)} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
  }
  const days = Math.round((minutes / 1440) * 10) / 10;
  return `durée ${String(days).replace('.', ',')} ${days > 1 ? 'jours' : 'jour'}`;
}

module.exports = { rangeRefusal, periodLabel, absenceStatus, durationLabel, isMoment, MESSAGES };
