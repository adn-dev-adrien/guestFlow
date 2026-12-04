// The pure half of the « Bain nordique » page of the arrival SAS (specs/sas/arrival-sas-rework.md rules 22-25): the words
// the page builds from what the server sent, and the note the recap keeps of a bath nobody planned yet.

const minutesOf = (time) => { const [h, m] = String(time).split(':').map(Number); return h * 60 + m; };

/** « 17:00 » → « 17 h », « 17:30 » → « 17 h 30 ». */
export function hourLabel(time) {
  const [h, m] = String(time).split(':');
  return Number(m) ? `${Number(h)} h ${m}` : `${Number(h)} h`;
}

/** The session's length: « 1 h », « 1 h 30 ». */
export function durationLabel(start, end) {
  const total = Math.max(0, minutesOf(end) - minutesOf(start));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

export const personsLabel = (n) => `${n} personne${n > 1 ? 's' : ''}`;

const resourcesOf = (data) => (Array.isArray(data && data.resources) ? data.resources : []);

/** The page is for stays that include the bath, sold or offered: the server names a resource then. */
export const isShown = (data) => resourcesOf(data).length > 0;

/** The hours left to place: the recap says so, the step being passable. */
export function recapNotes(value, data) {
  return resourcesOf(data).filter((r) => Number(r.hoursRemaining) > 0).map((r) => `${r.name} non planifié.`);
}
