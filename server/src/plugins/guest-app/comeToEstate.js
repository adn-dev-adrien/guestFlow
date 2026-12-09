/**
 * The « Venir au domaine » home card (specs/guest-app/guest-app-come-to-estate.md rules 2-5, 8-9, 11). Pure: the stay, its arrival marks,
 * the three settings and the instant come in; the server decides whether the card shows and every word and link arrives decided.
 */

const sdk = require('../sdk');
const { addDays, parisDate } = require('./currentStay');
const { parsePosition } = require('./places');
const { namedDirectionsLinks } = require('./directions');

const { dayReached } = sdk.coreModule('stayClock');
const { toParisIso } = sdk.coreModule('stayWindow');

const LEAD_DAYS = 2;
const AFTER_SAS_MS = 2 * 3600000;
const LAST_HOUR = '12:00';
const PLACE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const STORED_UTC = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/;

const WORDS = Object.freeze({
  fr: Object.freeze({ eyebrow: 'Itinéraire', title: 'Venir au domaine', action: 'Ouvrir l’itinéraire' }),
  en: Object.freeze({ eyebrow: 'Directions', title: 'Getting to the estate', action: 'Open directions' }),
});

/** Setting check of `arrivalGooglePlaceId`. → an error message or null. */
function placeIdError(value) {
  if (value === null || value === undefined || value === '') return null;
  return PLACE_ID.test(String(value)) ? null : 'Identifiant Google invalide (lettres, chiffres, - et _, 10 caractères au moins).';
}

/** Setting check of `arrivalName`. → an error message or null. */
function nameError(value) {
  return value === null || value === undefined || String(value).length <= 120 ? null : 'Nom trop long (120 caractères au plus).';
}

/** Setting check of `arrivalPosition`: empty, else a position the places parser reads. */
function positionError(value) {
  if (value === null || value === undefined || value === '') return null;
  return parsePosition(String(value)) ? null : 'Position invalide : saisir « latitude, longitude » ou un lien Google Maps.';
}

/** The stored `YYYY-MM-DD HH:MM:SS` (SQLite UTC, no zone) as an instant in ms, else NaN. */
function storedUtcMs(text) {
  const match = STORED_UTC.exec(String(text || '').trim());
  return match ? Date.parse(`${match[1]}T${match[2]}Z`) : NaN;
}

/** Rules 4-5 — the end of the card: 2 h after the SAS, never past the day after the arrival at 12:00 (Paris); a tick without a SAS ends it now. */
function beforeEnd({
  startDate, at, arrivalSasDoneAt, checkInDone,
}) {
  const wall = toParisIso(at);
  const nextDay = addDays(startDate, 1);
  const day = wall.slice(0, 10);
  if (day > nextDay || (day === nextDay && wall.slice(11, 16) >= LAST_HOUR)) return false;
  if (arrivalSasDoneAt) {
    const done = storedUtcMs(arrivalSasDoneAt);
    return Number.isNaN(done) ? false : at.getTime() < done + AFTER_SAS_MS;
  }
  return !checkInDone;
}

/** Rules 2-5 — shown from J-2 00:00 (Paris) until it ends. */
function cardShows({
  startDate, at, arrivalSasDoneAt = null, checkInDone = false,
}) {
  if (!startDate || !(at instanceof Date)) return false;
  if (!dayReached(addDays(startDate, -LEAD_DAYS), parisDate(at))) return false;
  return beforeEnd({
    startDate, at, arrivalSasDoneAt, checkInDone,
  });
}

/**
 * specs/guest-app/guest-app-bath-session-access.md rule 10bis — the same card on an outside bath session: from J-2 00:00 (Paris) before the session's day, until 2 h after the
 * arrival SAS was validated (`arrivedAt`, SQLite UTC); never validated, until the session's end.
 */
function sessionCardShows({
  date, sessionEnd, at, arrivedAt = null,
}) {
  if (!date || !(at instanceof Date) || !(sessionEnd instanceof Date)) return false;
  if (!dayReached(addDays(date, -LEAD_DAYS), parisDate(at))) return false;
  const arrived = arrivedAt ? storedUtcMs(arrivedAt) : NaN;
  const until = Number.isNaN(arrived) ? sessionEnd.getTime() : arrived + AFTER_SAS_MS;
  return at.getTime() < until;
}

/**
 * Rule 8 — the destination from the core settings (`{ name, position, placeId }`, `establishmentFacts.destinationOf`), or null while the name or the
 * position is missing.
 */
function destinationOf(raw) {
  const name = String((raw && raw.name) || '').trim();
  const position = parsePosition(String((raw && raw.position) || ''));
  if (!name || !position) return null;
  const placeId = String(raw.placeId || '').trim();
  return { name, ...position, placeId: PLACE_ID.test(placeId) ? placeId : '' };
}

/** The card as `/me` carries it. */
function cardView(destination, lang = 'fr') {
  const W = WORDS[lang] || WORDS.fr;
  return {
    eyebrow: W.eyebrow, title: W.title, detail: destination.name, action: W.action, links: namedDirectionsLinks(destination),
  };
}

module.exports = {
  cardShows, cardView, sessionCardShows, destinationOf, nameError, placeIdError, positionError, storedUtcMs,
};
