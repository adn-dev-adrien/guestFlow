/**
 * What an outside booking's link opens at an instant (specs/guest-app/guest-app-bath-session-access.md rules 6-8). Pure: the booking and the instant come in, nothing reads a database or a clock.
 *
 * The window is the stay's, on the session's own hours: three hours before the start to two hours after the end (`windowOfSession`). From the link's receipt until the window opens the guest
 * is in the `before` phase, inside it in `session`, after it `ended`.
 */

const sdk = require('../sdk');

const { windowOfSession } = sdk.coreModule('stayWindow');

const ENDED_SESSION_MS = 24 * 60 * 60 * 1000;

/** → { mode: 'before' | 'session' | 'ended', window } or null when the booking has no readable hours. */
function resolveVisit(booking, now) {
  const window = booking ? windowOfSession({ date: booking.date, startTime: booking.start, endTime: booking.end }) : null;
  if (!window) return null;
  if (now >= window.end) return { mode: 'ended', window };
  if (now >= window.start) return { mode: 'session', window };
  return { mode: 'before', window };
}

/** When a session of this phase stops being valid (rule 7): `before` ends when the window opens, `session` when it closes, `ended` a day after it opened. */
function expiryOf(resolved, at) {
  if (resolved.mode === 'before') return resolved.window.start;
  if (resolved.mode === 'session') return resolved.window.end;
  return new Date(at.getTime() + ENDED_SESSION_MS);
}

/**
 * Re-derived on every request (rule 8, and the « moved or extended session » edge case): the guest session lives as long as its phase, read from the live booking. → { mode, window, expiresAt }
 * or null when it is dead (booking gone, phase changed: the app exchanges its stored link again).
 */
function deriveVisit(session, booking, now) {
  const resolved = resolveVisit(booking, now);
  if (!resolved || resolved.mode !== session.mode) return null;
  if (resolved.mode === 'ended') {
    return now < new Date(session.expiresAt) ? { mode: 'ended', window: resolved.window, expiresAt: new Date(session.expiresAt) } : null;
  }
  return { mode: resolved.mode, window: resolved.window, expiresAt: expiryOf(resolved, now) };
}

module.exports = { deriveVisit, expiryOf, resolveVisit };
