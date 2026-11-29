/**
 * When a bath session may no longer be moved (specs/resources/resource-ignition-task.md rule 9, Adrien 2026-11-29).
 *
 * A session of a resource that takes time to heat cannot change its date or its start once (a) its ignition time — its start minus the
 * resource's heat-up — has passed, or (b) its « Démarrer » task is ticked, even before that time: somebody has lit the bath for that slot.
 * It applies to a stay's sessions (`reservation_resources.sessions`) and to the bookings made outside a stay (`resource_bookings`) alike, on
 * every path that moves one. Removing or cancelling a session is not a move.
 *
 * Pure: the instant, the stored sessions and the heat-up are arguments. The Paris wall clock is the one the sessions are written in.
 */

const { formatTimeShort } = require('./dateFr');
const { toParisIso } = require('./stayWindow');

const CODE = 'SESSION_MOVE_LOCKED';
const MESSAGE = 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.';

const dayOf = (value) => String(value || '').slice(0, 10);

/** Minutes since the epoch of a Paris wall-clock date and `HH:MM`, or NaN. */
function absoluteMinutes(date, time) {
  const [h, m] = String(formatTimeShort(time) || '').split(':').map(Number);
  const day = Date.parse(`${dayOf(date)}T00:00:00Z`);
  return Number.isFinite(day) && Number.isFinite(h) && Number.isFinite(m) ? day / 60000 + h * 60 + m : NaN;
}

/** True once the session's ignition time has passed or its « Démarrer » is ticked. `ignited`: the stored tick. */
function isLocked({ date, start, ignited = false, heatUpMinutes = 0, now = new Date() }) {
  if (ignited) return true;
  const paris = toParisIso(now);
  if (!paris) return false;
  const ignition = absoluteMinutes(date, start) - Math.max(0, Number(heatUpMinutes) || 0);
  return Number.isFinite(ignition) && absoluteMinutes(paris.slice(0, 10), paris.slice(11, 16)) >= ignition;
}

const keyOf = (s) => `${dayOf(s && s.date)}|${formatTimeShort(s && s.start)}`;

/**
 * The first stored session that a save would move while it is locked, or null. `stored`: `[{ date, start, ignitionDone }]`, `next`: what the save
 * leaves, `[{ date, start }]`. A stored session whose date and start are no longer there is a move when the save also brings a session that
 * was not stored — removing one alone is not. A new session is first taken for the move of an unlocked one: a locked session is only
 * refused when the save brings more new sessions than unlocked ones leave.
 */
function firstLockedMove({ stored = [], next = [], heatUpMinutes = 0, now = new Date() }) {
  const left = new Map();
  next.forEach((s) => left.set(keyOf(s), [...(left.get(keyOf(s)) || []), s]));
  const removed = [];
  stored.forEach((s) => {
    const kept = left.get(keyOf(s)) || [];
    if (kept.length > 0) kept.pop();
    else removed.push(s);
  });
  const added = [...left.values()].flat();
  const lockedOf = (s) => isLocked({ date: s.date, start: s.start, ignited: Boolean(s.ignitionDone), heatUpMinutes, now });
  const locked = removed.filter(lockedOf);
  if (!locked.length) return null;
  // A posted session that carries the tick can only be a ticked stored one that moved: it pairs with a ticked removed session first.
  // Only ever stricter — the hint never lifts a lock. A time-only lock has no such mark (known limit, rule 9).
  if (added.some((s) => s && s.ignitionDone)) {
    const ticked = locked.find((s) => s.ignitionDone);
    if (ticked) return ticked;
  }
  return added.length > removed.length - locked.length ? locked[0] : null;
}

/**
 * The fiche's save, resource by resource: `resources` are the lines posted (`[{ resourceId, sessions }]`), `storedOf(resourceId)` the sessions of
 * every line the stay holds on it, `heatUpOf(resourceId)` its heat-up. Returns `{ resourceId, date, start }` of the first locked session moved, or null.
 */
function firstLockedMoveOfLines(resources, { storedOf, heatUpOf, now = new Date() }) {
  const byResource = new Map();
  (Array.isArray(resources) ? resources : []).forEach((line) => {
    const id = Number(line && line.resourceId);
    if (!id || !Array.isArray(line.sessions)) return;
    byResource.set(id, [...(byResource.get(id) || []), ...line.sessions]);
  });
  for (const [resourceId, next] of byResource) {
    const moved = firstLockedMove({ stored: storedOf(resourceId) || [], next, heatUpMinutes: heatUpOf(resourceId), now });
    if (moved) return { resourceId, date: dayOf(moved.date), start: formatTimeShort(moved.start) };
  }
  return null;
}

/** The 409 body of a refused move, in the shape of the fiche's other session refusals. */
const refusalBody = (moved) => ({ error: MESSAGE, code: CODE, ...(moved ? { session: moved } : {}) });

module.exports = {
  CODE, MESSAGE, isLocked, firstLockedMove, firstLockedMoveOfLines, refusalBody,
};
