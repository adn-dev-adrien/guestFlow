// The hourly-resource sessions of the all-logements calendar (specs/planning/calendar-bath-sessions.md rule 2): the server shapes each
// item (title, client, logement, past, path); this only fetches the window.
import { api } from '../sdk';

/** `{ from, to, signal }` → `[{ key, date, startTime, endTime, title, label, sublabel, past, path }]`. */
export async function loadCalendarItems({ from, to, signal }) {
  const body = await api.getResourceBookingCalendarItems(from, to, { signal });
  return Array.isArray(body && body.items) ? body.items : [];
}
