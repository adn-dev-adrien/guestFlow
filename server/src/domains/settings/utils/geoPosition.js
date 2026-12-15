/**
 * The house's GPS position (specs/emails/session-confirmation-warm-and-calendar.md rule 13): « latitude, longitude » or a Google Maps link carrying them, kept as `45.1615892, 4.6299588`.
 *
 *   parsePosition(text)  → `{ lat, lng }` | null
 *   normalise(text)      → `lat, lng` | '' (empty input) | null (unreadable or out of range)
 *   POSITION_MESSAGE     the refusal shown under the field
 *
 * Pure. The stay app's own places keep their parser (plugin code is never imported by the core).
 */

const POSITION_MESSAGE = 'Position invalide : saisir « latitude, longitude » ou un lien Google Maps.';

const inRange = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
const NUMBER = '(-?\\d{1,3}(?:\\.\\d+)?)';
const PLAIN = new RegExp(`^\\s*${NUMBER}\\s*[,;\\s]\\s*${NUMBER}\\s*$`);
// A Google Maps link carries the pin as `!3d<lat>!4d<lng>` (the place itself), else the map's centre `@<lat>,<lng>`, else `q=<lat>,<lng>`.
const LINK_FORMS = Object.freeze([
  new RegExp(`!3d${NUMBER}!4d${NUMBER}`),
  new RegExp(`@${NUMBER},${NUMBER}`),
  new RegExp(`[?&](?:q|query|ll)=${NUMBER}(?:,|%2C)\\s*${NUMBER}`, 'i'),
]);

function parsePosition(text) {
  if (typeof text !== 'string' || text.length > 2000) return null;
  const value = text.trim();
  const plain = PLAIN.exec(value);
  let pair = plain ? [plain[1], plain[2]] : null;
  if (!pair && /^https?:\/\//i.test(value)) {
    const found = LINK_FORMS.map((form) => form.exec(value)).find(Boolean);
    pair = found ? [found[1], found[2]] : null;
  }
  if (!pair) return null;
  const lat = Number(pair[0]);
  const lng = Number(pair[1]);
  return inRange(lat, lng) ? { lat, lng } : null;
}

function normalise(text) {
  if (text === null || text === undefined || (typeof text === 'string' && text.trim() === '')) return '';
  const position = parsePosition(typeof text === 'string' ? text : String(text));
  return position ? `${position.lat}, ${position.lng}` : null;
}

module.exports = { parsePosition, normalise, POSITION_MESSAGE };
