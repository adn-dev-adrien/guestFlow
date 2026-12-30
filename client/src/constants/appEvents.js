// Window events the app fires for its own pages.

/** After every successful write (any method but GET/HEAD) — specs/planning/shell-and-home-day-first.md rule 11. */
export const DATA_CHANGED_EVENT = 'guestflow:data-changed';

/** Asks the top bar to open the « Mises à jour » panel (specs/plugins/plugin-updates-signalled.md rule 4). */
export const OPEN_UPDATES_EVENT = 'guestflow:open-updates';
