/**
 * Is a NEW bath session of a fiche a placement the planning offers? (specs/resources/resource-hourly-scheduling.md rule 19)
 *
 * Pricing never drops a session, so the fiche judges the sessions it is about to add where the occupancy is: inside the resource's opening hours, a multiple of its
 * step and at least its minimum, starting on the grid counted from the opening time or chained to another use (it starts as that use's reset ends, or its own reset
 * ends as that use starts — specs/resources/session-start-after-reset.md rule 7). A session the stay already stores is never judged: it is kept as stored whatever
 * today's settings are (rule 19, bath-slots-9).
 *
 * Pure: the caller gives the resources, the sessions already stored, what else uses the resource and its settings.
 */
const { formatTimeShort } = require('../../../shared/dateFr');

const CODE = 'SESSION_OUT_OF_HOURS';

const toMinutes = (time) => {
  const [h, m] = String(formatTimeShort(time) || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
};
const dayOf = (s) => String((s && s.date) || '').slice(0, 10);
const keyOf = (s) => `${dayOf(s)}|${formatTimeShort(s && s.start)}|${formatTimeShort(s && s.end)}`;

/**
 * @param {Array<{ resourceId, sessions? }>} lines  the fiche's resource lines
 * @param {(resourceId) => object|null} settingsOf  `{ openTime, closeTime, slotDuration, minimumUsageMinutes, turnoverMinutes }` of a scheduled hourly resource, else null
 * @param {object} [elsewhere]
 * @param {(resourceId, date) => Array<{ start, end }>} [elsewhere.occupiedOn]
 * @param {(resourceId) => Set<string>} [elsewhere.storedOf]  `date|start|end` of the stay's stored sessions
 * @returns {{ resourceId, date, start, end } | null} the first new session no planning slot offers
 */
function firstMisplacedSession(lines, settingsOf, { occupiedOn = () => [], storedOf = () => new Set() } = {}) {
  const all = Array.isArray(lines) ? lines : [];
  const postedOn = (resourceId, day) => all
    .filter((l) => Number(l && l.resourceId) === resourceId)
    .flatMap((l) => (Array.isArray(l.sessions) ? l.sessions : []))
    .filter((s) => s && dayOf(s) === day);
  for (const line of all) {
    const resourceId = Number(line && line.resourceId);
    const sessions = (Array.isArray(line && line.sessions) ? line.sessions : []).filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(dayOf(s)));
    if (sessions.length === 0) continue;
    const settings = settingsOf(resourceId);
    if (!settings) continue;
    const stored = storedOf(resourceId) || new Set();
    for (const session of sessions) {
      if (stored.has(keyOf(session))) continue;
      const uses = [
        ...(occupiedOn(resourceId, dayOf(session)) || []),
        ...postedOn(resourceId, dayOf(session)).filter((other) => other !== session),
      ];
      if (placementOf(session, settings, uses) !== 'misplaced') continue;
      return { resourceId, date: dayOf(session), start: formatTimeShort(session.start), end: formatTimeShort(session.end) };
    }
  }
  return null;
}

/**
 * How a session sits on the resource's planning: `grid` (inside the hours, whole steps, starting on the grid counted from the opening time), `chained` (the same but
 * starting as another use's reset ends or ending as one starts), `misplaced` (anything else). `uses` = `[{ start, end }]` of the other uses of the day.
 */
function placementOf(session, settings, uses = []) {
  const step = Math.max(1, Number(settings.slotDuration) || 60);
  const shortest = Math.max(step, Number(settings.minimumUsageMinutes) || 0);
  const reset = Math.max(0, Number(settings.turnoverMinutes) || 0);
  const open = settings.openTime ? toMinutes(settings.openTime) : 0;
  const close = settings.closeTime ? toMinutes(settings.closeTime) : Infinity;
  const start = toMinutes(session.start);
  const end = toMinutes(session.end);
  if (!(end > start)) return 'misplaced';
  if (start < open || end > close) return 'misplaced';
  if ((end - start) % step !== 0 || end - start < shortest) return 'misplaced';
  if ((start - open) % step === 0) return 'grid';
  const chained = uses.map((use) => ({ start: toMinutes(use.start), end: toMinutes(use.end) })).filter((use) => use.end > use.start)
    .some((use) => use.end + reset === start || end + reset === use.start);
  return chained ? 'chained' : 'misplaced';
}

/**
 * The stored sessions the planning would not put on its grid, for the fiche picker: `{ 'date|start|end': 'chained' | 'offGrid' }` — a stored session is always shown as stored.
 */
function offGridPlacements(sessions, settings, occupiedOn = () => []) {
  const out = {};
  const list = (Array.isArray(sessions) ? sessions : []).filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(dayOf(s)));
  if (!settings) return out;
  for (const session of list) {
    const uses = [...(occupiedOn(dayOf(session)) || []), ...list.filter((o) => o !== session && dayOf(o) === dayOf(session))];
    const kind = placementOf(session, settings, uses);
    if (kind !== 'grid') out[keyOf(session)] = kind === 'chained' ? 'chained' : 'offGrid';
  }
  return out;
}

function refusalBody(misplaced) {
  return {
    error: `Séance de ${misplaced.start} à ${misplaced.end} hors des créneaux de la ressource.`,
    code: CODE,
    conflict: misplaced,
  };
}

module.exports = { firstMisplacedSession, placementOf, offGridPlacements, refusalBody, keyOf, SESSION_OUT_OF_HOURS: CODE };
