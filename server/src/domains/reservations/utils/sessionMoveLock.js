/**
 * When a bath session may no longer be moved (specs/resources/resource-ignition-task.md rule 9, Adrien 2026-11-29).
 *
 * A session of a resource that takes time to heat cannot change its date or its start once (a) its ignition time — its start minus the
 * resource's heat-up — has passed, or (b) its « Démarrer » task is ticked, even before that time: somebody has lit the bath for that slot.
 * It applies to a stay's sessions (`reservation_resources.sessions`) and to the bookings made outside a stay (`resource_bookings`) alike, on
 * every path that moves one. Removing or cancelling a session is not a move.
 *
 * Since specs/guest-app/guest-bath-session-move.md rule 8 the lock WARNS the staff instead of refusing for good: the refusal is the first answer,
 * and the save repeated with `confirmHeatingMove: true` passes (`confirmedMove`). The moved session keeps its « Démarrer » tick on the same day and
 * loses it on another (`settleTicks`).
 *
 * Pure: the instant, the stored sessions and the heat-up are arguments. The Paris wall clock is the one the sessions are written in.
 */

const { formatTimeShort } = require('../../../shared/dateFr');
const { toParisIso } = require('./stayWindow');

const CODE = 'SESSION_MOVE_LOCKED';
const MESSAGE = 'La séance est déjà en chauffe : l’heure ne peut plus être changée.';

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

/** True once the session's start has passed (guest-bath-session-move rule 4: a started session is not moved by a guest). */
function hasStarted({ date, start, now = new Date() }) {
  const paris = toParisIso(now);
  if (!paris) return false;
  const at = absoluteMinutes(date, start);
  return Number.isFinite(at) && absoluteMinutes(paris.slice(0, 10), paris.slice(11, 16)) >= at;
}

/** The flag of a confirmed move: a boolean `true` only (rule 8), whatever a body carries. */
const confirmedMove = (body) => Boolean(body) && body.confirmHeatingMove === true;

const keyOf = (s) => `${dayOf(s && s.date)}|${formatTimeShort(s && s.start)}`;

/**
 * The first stored session that a save would move while it is locked, or null. `stored`: `[{ date, start, ignitionDone }]`, `next`: what the save
 * leaves, `[{ date, start }]`. A stored session whose date and start are no longer there is a move when the save also brings a session that
 * was not stored — removing one alone is not. The new session is never taken for the move of a free session that disappears in the same save:
 * a time-only lock leaves no mark on the posted list, so « remove a free session, move a locked one » cannot be told from « remove both, add
 * one » — refused, and the operator splits it in two saves (remove, then add). Only the stored ticks and clock decide.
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
  return locked.length && added.length ? locked.find((s) => s.ignitionDone) || locked[0] : null;
}

/**
 * The stored sessions a save moves, paired with the sessions it brings: `[{ from, to }]`. A moved session goes to a session of the same day first
 * (the nearest start), then to any left, a ticked one to a posted tick before anything else; pairs stop when either side runs out.
 */
function movedPairs({ stored = [], next = [] }) {
  const left = new Map();
  next.forEach((s) => left.set(keyOf(s), [...(left.get(keyOf(s)) || []), s]));
  const removed = [];
  stored.forEach((s) => {
    const kept = left.get(keyOf(s)) || [];
    if (kept.length > 0) kept.pop();
    else removed.push(s);
  });
  const added = [...left.values()].flat();
  const pairs = [];
  removed.slice().sort((a, b) => Number(Boolean(b.ignitionDone)) - Number(Boolean(a.ignitionDone)) || keyOf(a).localeCompare(keyOf(b))).forEach((from) => {
    if (!added.length) return;
    const sameDay = added.filter((s) => dayOf(s.date) === dayOf(from.date));
    // A posted tick can only come from a ticked session that moved: it names its own target.
    const ticked = from.ignitionDone ? added.filter((s) => s.ignitionDone) : [];
    const tickedSameDay = ticked.filter((s) => dayOf(s.date) === dayOf(from.date));
    const pool = [tickedSameDay, ticked, sameDay].find((list) => list.length) || added;
    const distance = (s) => Math.abs(absoluteMinutes(s.date, s.start) - absoluteMinutes(from.date, from.start));
    const to = pool.reduce((best, s) => (distance(s) < distance(best) ? s : best), pool[0]);
    added.splice(added.indexOf(to), 1);
    pairs.push({ from, to });
  });
  return pairs;
}

/**
 * Rule 8 — the tick of a session that moves: kept on the same day, cleared on another. Only the STORED tick decides: `lines` (`[{ resourceId, sessions }]`)
 * are mutated in place. `storedOf(resourceId)` → the stored sessions.
 */
function settleTicks(lines, { storedOf }) {
  const byResource = new Map();
  (Array.isArray(lines) ? lines : []).forEach((line) => {
    const id = Number(line && line.resourceId);
    if (id && Array.isArray(line.sessions)) byResource.set(id, [...(byResource.get(id) || []), ...line.sessions]);
  });
  byResource.forEach((next, id) => {
    movedPairs({ stored: storedOf(id) || [], next }).forEach(({ from, to }) => {
      if (from.ignitionDone && dayOf(from.date) === dayOf(to.date)) to.ignitionDone = true;
      else delete to.ignitionDone;
    });
  });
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
  CODE, MESSAGE, isLocked, hasStarted, confirmedMove, movedPairs, settleTicks, firstLockedMove, firstLockedMoveOfLines, refusalBody,
};
