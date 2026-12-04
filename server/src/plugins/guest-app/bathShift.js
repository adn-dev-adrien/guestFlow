/**
 * The move of a bath session a guest asks for (specs/guest-app/guest-bath-session-move.md rules 1-5; the arrival hour's own, specs/guest-app/guest-app-arrival-time.md
 * rules 32-40; « Changer une séance », specs/guest-app/guest-app-bath-home-scheduling.md rules 21, 23). Pure: the stored sessions, the shifts already recorded and
 * the hour come in.
 *
 * Three regimes (`regimeOf`): `free` — any bookable slot of the stay; `heating` — later only, the same day, one hour at most in total counted from the first
 * start the heating shift was made from; `started` — not movable. What the planning judges (neighbours with turnover, the opening and the service hours,
 * the heat-up of a free target) is the caller's: it asks the scheduler for each candidate.
 */

const sdk = require('../sdk');
const { clockLabel } = require('./homeHighlight');

const moveLock = sdk.coreModule('sessionMoveLock');

const MAX_SHIFT_MINUTES = 60;
const STEP_MINUTES = 30;

const minutesOf = (time) => {
  const [h, m] = String(time || '').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};
const clockOf = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Rules 1-4 — the regime of a stored session: `started` once its start has passed; `heating` once its ignition time has passed or its « Démarrer » is ticked, or
 * as long as a heating shift is recorded on it (rule 3); `free` otherwise. `session`: `{ date, start, ignitionDone? }`.
 */
function regimeOf({
  session, heatUpMinutes = 0, recorded = false, now = new Date(),
}) {
  if (moveLock.hasStarted({ date: session.date, start: session.start, now })) return 'started';
  if (recorded || moveLock.isLocked({
    date: session.date, start: session.start, ignited: Boolean(session.ignitionDone), heatUpMinutes, now,
  })) return 'heating';
  return 'free';
}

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
    tooFar: 'Le bain ne peut être décalé que d’une heure au plus. Il reste à son heure.',
    noneFree: 'Aucun horaire libre. Le bain reste à son heure.',
    started: 'La séance a commencé : elle ne peut plus être déplacée.',
    heating: 'Le bain est en chauffe : une heure plus tard au maximum.',
    lowered: (amount) => `Votre note baisse de ${amount}`,
    kept: 'Le supplément déjà réglé n’est pas remboursable.',
    free: 'Sans supplément',
    evening: (amount) => `+ ${amount} soirée`,
    resource: 'Bain nordique',
    linkTitle: 'Changement de séance',
  }),
  en: Object.freeze({
    before: (time) => `Your nordic bath is booked at ${time}, before you arrive.`,
    tooFar: 'The bath can only be moved by an hour at most. It stays as it is.',
    noneFree: 'No free time. The bath stays as it is.',
    started: 'The session has started: it can no longer be moved.',
    heating: 'The bath is heating: one hour later at most.',
    lowered: (amount) => `Your bill goes down by ${amount}`,
    kept: 'The supplement already paid is not refundable.',
    free: 'No extra charge',
    evening: (amount) => `+ ${amount} evening`,
    resource: 'Nordic bath',
    linkTitle: 'Session change',
  }),
});

const wordsOf = (lang) => WORDS[lang] || WORDS.fr;
const label = (time, lang) => clockLabel(time, lang);

/** A length in minutes as the SAS page says it: « 45 min », « 1 h », « 1 h 30 ». */
function durationLabel(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

module.exports = {
  MAX_SHIFT_MINUTES, STEP_MINUTES, candidateStarts, clockOf, durationLabel, label, minutesOf, regimeOf, sessionsBeforeArrival, wordsOf,
};
