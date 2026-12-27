// The pure half of the « Bain nordique » page of the arrival SAS (specs/sas/arrival-sas-rework.md rules 22-25): the words
// the page builds from what the server sent, and the note the recap keeps of a bath nobody planned yet.

const resourcesOf = (data) => (Array.isArray(data && data.resources) ? data.resources : []);

/** The page is for stays that include the bath, sold or offered: the server names a resource then. */
export const isShown = (data) => resourcesOf(data).length > 0;

/** The hours left to place: the recap says so, the step being passable. */
export function recapNotes(value, data) {
  return resourcesOf(data).filter((r) => Number(r.hoursRemaining) > 0).map((r) => `${r.name} : aucune séance planifiée.`);
}
