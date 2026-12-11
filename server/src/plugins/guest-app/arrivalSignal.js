/**
 * « Signaler mon arrivée » (specs/guest-app/guest-app-arrival-signal.md rules 1-4, 6, 12-13, 15). Pure: the instants, the arrival's marks and the guest's language come in;
 * the window, the card's state and every word the app and the staff read go out. Nothing here reads a clock or a database.
 */

const sdk = require('../sdk');
const { addDays } = require('./currentStay');
const { timeLabel } = require('./orderLabels');
const arrivalTime = require('./arrivalTime');

const { wallClockToDate, toParisIso } = sdk.coreModule('stayWindow');

const OPENS_BEFORE_MS = 3 * 60 * 60 * 1000;
const PUSH_CHANNEL = 'guest-arrived';

const WORDS = Object.freeze({
  fr: Object.freeze({
    action: 'Signaler mon arrivée',
    title: 'Vous êtes arrivé ?',
    sent: (hour) => `L’équipe est prévenue · ${hour}`,
  }),
  en: Object.freeze({
    action: 'Let us know you’re here',
    title: 'Have you arrived?',
    sent: (hour) => `The team has been told · ${hour}`,
  }),
});

const wordsOf = (lang) => WORDS[lang] || WORDS.fr;

/** The Paris wall clock of an instant: `{ date, time }`. */
const parisOf = (instant) => {
  const iso = toParisIso(instant instanceof Date ? instant : new Date(instant));
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};

const midnightAfter = (date) => wallClockToDate(addDays(date, 1), '00:00');

/** Rule 1 — a stay: from the planned arrival − 3 h until the end of the arrival day (Europe/Paris). */
function stayWindow({ startDate, checkInTime }) {
  const planned = wallClockToDate(startDate, checkInTime);
  if (!planned) return null;
  return { opensAt: new Date(planned.getTime() - OPENS_BEFORE_MS), closesAt: midnightAfter(startDate) };
}

/** Rule 1 — a bath session: from the start − 3 h until its end (a session never crosses midnight). */
function sessionWindow({ date, start, sessionEnd }) {
  const planned = wallClockToDate(date, start);
  if (!planned) return null;
  const midnight = midnightAfter(date);
  return { opensAt: new Date(planned.getTime() - OPENS_BEFORE_MS), closesAt: sessionEnd < midnight ? sessionEnd : midnight };
}

/**
 * Rules 2-3 — where the signal stands: `done` (the arrival is validated), `closed` (the window is over), `sent`, `early` (before the window) or `open`.
 * The guest app only ever sees `open` and `sent`; the others are refusals or nothing.
 */
function stateOf({
  window, validated = false, signalledAt = null, at,
}) {
  if (!window || validated) return validated ? 'done' : 'closed';
  if (at >= window.closesAt) return 'closed';
  if (signalledAt) return 'sent';
  return at < window.opensAt ? 'early' : 'open';
}

/** The hour as the guest reads it: « 16 h 42 » / « 4:42 pm ». */
function hourLabel(instant, lang = 'fr') {
  const { time } = parisOf(instant);
  if (lang !== 'en') return timeLabel(time, 'fr');
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * Rule 3 — what `/me` (a stay) or the « Ma séance » card (a bath) carries, or null when the window says nothing. `planned`: the stay's arrival hour, which its card repeats under the title.
 */
function view({
  state, signalledAt = null, planned = null, lang = 'fr',
}) {
  if (state !== 'open' && state !== 'sent') return null;
  const W = wordsOf(lang);
  const stay = planned ? { title: W.title, detail: arrivalTime.wordsOf(lang).saidTitle(timeLabel(planned, lang)) } : {};
  if (state === 'open') return { state, label: W.action, ...stay };
  const sentLabel = hourLabel(signalledAt, lang);
  return {
    state, label: W.sent(sentLabel), sentAt: new Date(signalledAt).toISOString(), sentLabel, ...stay,
  };
}

/** Rule 6 — the POST's answer. */
const sentAnswer = (signalledAt, lang = 'fr') => ({ sentAt: new Date(signalledAt).toISOString(), sentLabel: hourLabel(signalledAt, lang) });

/** Rules 12-13 — the staff's push, in French. A stay: « Claire Morel · 16 h 42 (prévu 16 h) »; a bath: « Claire · séance 18 h – 20 h ». */
function pushOf({
  kind, lodging, name, signalledAt, planned, start, end,
}) {
  const body = kind === 'bath'
    ? `${name} · séance ${timeLabel(start)} – ${timeLabel(end)}`
    : `${name} · ${hourLabel(signalledAt)} (prévu ${timeLabel(planned)})`;
  return { title: `Client arrivé — ${lodging}`, body: body.trim() };
}

/** Rule 13 — the arrival SAS of a stay (its fiche while the SAS plugin is off, as `arrivalDeparturePushRunner`), of a bath's passage. */
function pushUrl({ kind, id, isSasLive }) {
  const n = Number(id);
  if (kind === 'bath') return `/passages/${n}?sas=arrival`;
  return isSasLive() ? `/planning?sas=arrival&reservationId=${n}` : `/reservations/${n}`;
}

/** Rule 15 — the staff's lines: the fiche's « Arrivé à 16 h 42 (signalé par le client) » and the planning's chip « Arrivé 16 h 42 ». */
function staffView(signalledAt) {
  const hour = hourLabel(signalledAt, 'fr');
  return {
    at: new Date(signalledAt).toISOString(), line: `Arrivé à ${hour} (signalé par le client)`, chip: `Arrivé ${hour}`,
  };
}

module.exports = {
  PUSH_CHANNEL, hourLabel, parisOf, pushOf, pushUrl, sentAnswer, sessionWindow, stateOf, staffView, stayWindow, view, wordsOf,
};
