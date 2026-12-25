/**
 * What the school holidays list prints beside a period (specs/pricing/closures-absences-split.md rule 6): its state today and
 * where its dates come from, and each zone's dates in words. A zone's `_end` is the back-to-school day.
 */

const ZONES = ['A', 'B', 'C'];

/** `past` once every zone is back at school, `current` once the first zone has left, else `upcoming`. `today`: `YYYY-MM-DD`. */
function periodStatus(row, today) {
  const starts = ZONES.map((z) => row[`zone${z}_start`]).filter(Boolean).sort();
  const ends = ZONES.map((z) => row[`zone${z}_end`]).filter(Boolean).sort();
  if (!ends.length || ends[ends.length - 1] <= today) return 'past';
  return starts[0] <= today ? 'current' : 'upcoming';
}

/** `official` (imported, untouched), `locked` (imported, then edited by hand), `manual` (added by hand). */
function periodOrigin({ externalRef, isLocked }) {
  if (!externalRef) return 'manual';
  return isLocked ? 'locked' : 'official';
}

const dayText = (day) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${day}T12:00:00Z`));
const lastDay = (backDay) => new Date(Date.parse(`${backDay}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** « 19 déc. → 3 janv. » per zone — first day to the last day off, the day before the back-to-school day; null for a zone without dates. */
function zoneLabels(row) {
  return Object.fromEntries(ZONES.map((z) => {
    const start = row[`zone${z}_start`];
    const end = row[`zone${z}_end`];
    return [z, start && end ? `${dayText(start)} → ${dayText(lastDay(end))}` : null];
  }));
}

module.exports = { periodStatus, periodOrigin, zoneLabels };
