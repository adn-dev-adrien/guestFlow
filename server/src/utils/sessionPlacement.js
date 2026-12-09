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
const { formatTimeShort } = require('./dateFr');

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
    const step = Math.max(1, Number(settings.slotDuration) || 60);
    const shortest = Math.max(step, Number(settings.minimumUsageMinutes) || 0);
    const reset = Math.max(0, Number(settings.turnoverMinutes) || 0);
    const open = settings.openTime ? toMinutes(settings.openTime) : 0;
    const close = settings.closeTime ? toMinutes(settings.closeTime) : Infinity;
    for (const session of sessions) {
      if (stored.has(keyOf(session))) continue;
      const start = toMinutes(session.start);
      const end = toMinutes(session.end);
      const refused = { resourceId, date: dayOf(session), start: formatTimeShort(session.start), end: formatTimeShort(session.end) };
      if (!(end > start)) return refused;
      if (start < open || end > close) return refused;
      if ((end - start) % step !== 0 || end - start < shortest) return refused;
      if ((start - open) % step === 0) continue;
      const uses = [
        ...(occupiedOn(resourceId, dayOf(session)) || []),
        ...postedOn(resourceId, dayOf(session)).filter((other) => other !== session),
      ].map((use) => ({ start: toMinutes(use.start), end: toMinutes(use.end) })).filter((use) => use.end > use.start);
      if (!uses.some((use) => use.end + reset === start || end + reset === use.start)) return refused;
    }
  }
  return null;
}

function refusalBody(misplaced) {
  return {
    error: `Séance de ${misplaced.start} à ${misplaced.end} hors des créneaux de la ressource.`,
    code: CODE,
    conflict: misplaced,
  };
}

module.exports = { firstMisplacedSession, refusalBody, keyOf, SESSION_OUT_OF_HOURS: CODE };
