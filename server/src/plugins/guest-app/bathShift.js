/**
 * The shift of a bath session the arrival hour calls for (specs/guest-app/guest-app-arrival-time.md rules 32-40; also « Changer une séance »,
 * specs/guest-app/guest-app-bath-home-scheduling.md rules 21, 23). Pure: the stored sessions, the shifts already recorded and the hour come in.
 *
 * A session moves LATER only, by at most one hour in total counted from its first stored start, on the same day and for the same duration.
 * What the planning judges (neighbours with turnover and heat-up, the opening and the service hours, the move lock) is the caller's: it asks the
 * scheduler for each candidate this module lists.
 */

const { clockLabel } = require('./homeHighlight');

const MAX_SHIFT_MINUTES = 60;
const STEP_MINUTES = 30;

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};
const clockOf = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** The sessions of the arrival day that start before the new hour: the ones the sheet warns about (rule 32). `lines`: `[{ resourceId, sessions: [{ date, start, end, ignitionDone? }] }]`. */
function sessionsBeforeArrival({ lines = [], startDate, time }) {
  return lines.flatMap((line) => (Array.isArray(line.sessions) ? line.sessions : [])
    .filter((s) => s && s.date === startDate && minutesOf(s.start) < minutesOf(time))
    .map((s) => ({
      resourceId: Number(line.resourceId), date: s.date, start: s.start, end: s.end, ignitionDone: Boolean(s.ignitionDone),
    })))
    .sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`));
}

/**
 * The starts a session may be moved to (rule 33): later than where it is now, at most `MAX_SHIFT_MINUTES` after its first stored start
 * (`originalStart`), never before `notBefore` (the new arrival), the duration kept, the day not left.
 */
function candidateStarts({
  originalStart, currentStart, end, notBefore = null,
}) {
  const duration = minutesOf(end) - minutesOf(currentStart);
  const ceiling = minutesOf(originalStart) + MAX_SHIFT_MINUTES;
  const floor = Math.max(minutesOf(currentStart) + 1, notBefore ? minutesOf(notBefore) : 0);
  const out = [];
  for (let m = minutesOf(originalStart) + STEP_MINUTES; m <= ceiling; m += STEP_MINUTES) {
    if (m >= floor && m + duration <= 24 * 60) out.push({ start: clockOf(m), end: clockOf(m + duration) });
  }
  return out;
}

const WORDS = Object.freeze({
  fr: Object.freeze({
    before: (time) => `Votre bain nordique est prévu à ${time}, avant votre arrivée.`,
    tooFar: 'Le bain ne peut être décalé que d’une heure au plus : aucun horaire possible après votre arrivée. Il reste à son heure.',
    noneFree: 'Aucun horaire libre après votre arrivée. Le bain reste à son heure.',
    locked: 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.',
    free: 'Sans supplément',
    evening: (amount) => `+ ${amount} soirée`,
    resource: 'Bain nordique',
    linkTitle: 'Changement de séance',
  }),
  en: Object.freeze({
    before: (time) => `Your nordic bath is booked at ${time}, before you arrive.`,
    tooFar: 'The bath can only be moved by an hour at most: no time is possible after your arrival. It stays as it is.',
    noneFree: 'No free time after your arrival. The bath stays as it is.',
    locked: 'The bath is already heating: the time can no longer be changed.',
    free: 'No extra charge',
    evening: (amount) => `+ ${amount} evening`,
    resource: 'Nordic bath',
    linkTitle: 'Session change',
  }),
});

const wordsOf = (lang) => WORDS[lang] || WORDS.fr;
const label = (time, lang) => clockLabel(time, lang);

module.exports = {
  MAX_SHIFT_MINUTES, STEP_MINUTES, candidateStarts, clockOf, label, minutesOf, sessionsBeforeArrival, wordsOf,
};
