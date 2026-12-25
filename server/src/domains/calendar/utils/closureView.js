/**
 * What the closures list and the closure dialog print (specs/pricing/closures-absences-split.md rules 6, 8, 12): the state of a
 * closure today, its period in words, its nights and the effect lines. The client renders them and computes nothing.
 * A closure covers the nights `startDate ≤ d < endDate`: `endDate` is the day it reopens.
 */

const DAY_MS = 86400000;
const toMs = (day) => Date.parse(`${day}T12:00:00Z`);
const addDays = (day, n) => new Date(toMs(day) + n * DAY_MS).toISOString().slice(0, 10);

const dayText = (day, withYear) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}),
}).format(new Date(`${day}T12:00:00Z`));

/** `past` once it has reopened, `current` while its first night has come, else `upcoming`. `today`: `YYYY-MM-DD`, the operator's day. */
function closureStatus({ startDate, endDate }, today) {
  if (endDate <= today) return 'past';
  return startDate <= today ? 'current' : 'upcoming';
}

const nightsOf = ({ startDate, endDate }) => Math.round((toMs(endDate) - toMs(startDate)) / DAY_MS);

/** « du lun. 1 févr. au dim. 28 févr. 2027 inclus » (a single night: its day); a year is said when it is not the present one. */
function closurePeriodLabel({ startDate, endDate }, today) {
  const last = addDays(endDate, -1);
  const year = today.slice(0, 4);
  const withEnd = last.slice(0, 4) !== year;
  if (startDate === last) return dayText(startDate, withEnd);
  const withStart = startDate.slice(0, 4) !== year && startDate.slice(0, 4) !== last.slice(0, 4);
  return `du ${dayText(startDate, withStart)} au ${dayText(last, withEnd)} inclus`;
}

/** The lines the closure dialog shows once its dates are valid. `propertyName` null: every lodging. */
function closureEffects({ propertyName = null, startDate, endDate }, today) {
  const nights = nightsOf({ startDate, endDate });
  const scope = propertyName ? `pour ${propertyName}` : 'pour tous les logements';
  const lines = [
    `${nights} ${nights > 1 ? 'nuits fermées' : 'nuit fermée'}, ${closurePeriodLabel({ startDate, endDate }, today)}, ${scope}.`,
    'Bloquées sur le site, les plateformes et l’iCal dès l’enregistrement.',
  ];
  if (!propertyName) lines.push('Bain fermé pendant ces jours.');
  return lines;
}

module.exports = { closureStatus, nightsOf, closurePeriodLabel, closureEffects };
