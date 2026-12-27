/**
 * What the school holidays list prints beside a period (specs/pricing/closures-absences-split.md rule 6): its state today and
 * where its dates come from, and each zone's dates in words. A zone's `_end` is its last day off, included (rule 2).
 */

const ZONES = ['A', 'B', 'C'];

/** `past` once every zone's last day off is over, `current` once the first zone has left, else `upcoming`. `today`: `YYYY-MM-DD`. */
function periodStatus(row, today) {
  const starts = ZONES.map((z) => row[`zone${z}_start`]).filter(Boolean).sort();
  const ends = ZONES.map((z) => row[`zone${z}_end`]).filter(Boolean).sort();
  if (!ends.length || ends[ends.length - 1] < today) return 'past';
  return starts[0] <= today ? 'current' : 'upcoming';
}

/** `official` (imported, untouched), `locked` (imported, then edited by hand), `manual` (added by hand). */
function periodOrigin({ externalRef, isLocked }) {
  if (!externalRef) return 'manual';
  return isLocked ? 'locked' : 'official';
}

const dayText = (day, withYear) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'UTC', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}),
}).format(new Date(`${day}T12:00:00Z`));

/**
 * « 19 déc. 2026 → 3 janv. » per zone — first to last day off; a single day said once; null for a zone without dates.
 * A year is said when it is not the present one (`today`: `YYYY-MM-DD`), as the closures' period does.
 */
function zoneLabels(row, today) {
  const year = String(today || '').slice(0, 4);
  return Object.fromEntries(ZONES.map((z) => {
    const start = row[`zone${z}_start`];
    const end = row[`zone${z}_end`];
    if (!start || !end) return [z, null];
    const withEnd = end.slice(0, 4) !== year;
    if (start === end) return [z, dayText(start, withEnd)];
    const withStart = start.slice(0, 4) !== year && start.slice(0, 4) !== end.slice(0, 4);
    return [z, `${dayText(start, withStart)} → ${dayText(end, withEnd)}`];
  }));
}

module.exports = { periodStatus, periodOrigin, zoneLabels };
