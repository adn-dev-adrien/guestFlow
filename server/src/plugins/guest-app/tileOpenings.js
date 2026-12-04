/**
 * When each tile that opens later opens (specs/guest-app/guest-app-feedback-4-14.md rules 6, 9, 9a). Pure: the stay's window, the
 * Sowel key's start, the departing stays' windows and the instant come in, instants and marks go out.
 *
 *   gate  — the start of the stay's Sowel key as the house holds it; the window's start while no key was read yet;
 *   home  — 12:00 Europe/Paris on the arrival day, or, when the same lodging has a departure that day, the closing of that
 *           departing stay if later: two stays never drive the same lodging's devices at once;
 *   other — the stay window's start.
 * Everything closes with the stay window (rule 9b): nothing here moves that end.
 */

const sdk = require('../sdk');

const { wallClockToDate, toParisIso } = sdk.coreModule('stayWindow');

const DOMOTIQUE_NOON = '12:00';

/** The stay-only modules that own an opening instant: the tile exists, locked, before it. */
const TIMED_KEYS = Object.freeze(['gate', 'home']);

const asDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * Rule 9a — `{ gate, home }`, each a `Date`. `gateKeyStartsAt`: the key row's `startsAt` (ISO) or null; `departingWindowEnds`: the
 * window ends of the stays leaving the same lodging on the arrival day.
 */
function tileOpenings({ stay, window, gateKeyStartsAt = null, departingWindowEnds = [] }) {
  const keyStart = asDate(gateKeyStartsAt);
  const noon = wallClockToDate(String(stay.startDate), DOMOTIQUE_NOON);
  const ends = departingWindowEnds.map(asDate).filter(Boolean);
  const home = [noon, ...ends].filter(Boolean).reduce((latest, at) => (at > latest ? at : latest), noon || window.start);
  // A pre-arrival session never reaches the gate before the stay window opens: a key that starts earlier opens it with the window.
  return { gate: keyStart && keyStart > window.start ? keyStart : window.start, home };
}

/** The Europe/Paris calendar day of an instant. */
const parisDay = (instant) => (toParisIso(instant) || '').slice(0, 10);

/**
 * Rule 9 — until when a tile that opened at `opensAt` is « new »: the end of the Paris day it opened, and only on that day. Null for
 * a tile still locked or opened on an earlier day.
 */
function newUntil(opensAt, now) {
  if (!opensAt || now < opensAt || parisDay(opensAt) !== parisDay(now)) return null;
  const day = parisDay(now);
  const next = new Date(Date.parse(`${day}T12:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return wallClockToDate(next, '00:00');
}

module.exports = {
  DOMOTIQUE_NOON, TIMED_KEYS, newUntil, tileOpenings,
};
