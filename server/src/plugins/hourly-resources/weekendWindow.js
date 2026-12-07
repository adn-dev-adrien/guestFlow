/**
 * The weekend of an hourly resource, as a window of the week set on the resource (specs/resources/hourly-weekend-window.md, rules 1-3, 12).
 *
 * `{ startDay, startTime, endDay, endTime, holidays }` — days 0 (Sunday) to 6 (Saturday), times `HH:MM` (`endTime` may be `24:00`, « the end of that day »). The window may wrap over the
 * end of the week. The band of a slice (day / evening) is another axis: it stays decided by the resource's evening switch alone.
 *
 * Pure module: no DB, no Date.now(). The French public holidays come from the SDK's own calendar.
 */

const sdk = require('../sdk');

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY = 1440;
const WEEK = 7 * DAY;
const STEP_MINUTES = 30;

const BAD_TIME = 'Heure invalide : une demi-heure pleine est attendue (ex. 17:00).';
const BAD_SPAN = 'Le week-end doit durer moins d’une semaine : le début et la fin sont identiques.';

const clockToMinutes = (value) => {
  const match = typeof value === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const minutesToClock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const asMinutes = (value) => (typeof value === 'number' ? value : clockToMinutes(value));

// The French public holidays of a year, kept per year; the eve of one is the day before it, across the year's end.
const holidayYears = new Map();
function holidaysOf(year) {
  if (!holidayYears.has(year)) holidayYears.set(year, new Set(sdk.calendar.frenchPublicHolidays(year).map((holiday) => holiday.date)));
  return holidayYears.get(year);
}
const isPublicHoliday = (date) => ISO_DATE.test(String(date || '')) && holidaysOf(Number(String(date).slice(0, 4))).has(date);
function isEveOfPublicHoliday(date) {
  const match = ISO_DATE.exec(String(date || ''));
  if (!match) return false;
  const next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1)).toISOString().slice(0, 10);
  return isPublicHoliday(next);
}

/** The window that reproduces what the weekend was before it was a setting (rule 10): Friday from the evening switch to Sunday's end, holidays on; no evening switch → Saturday and Sunday. */
function legacyWindow(eveningStart) {
  const minutes = eveningStart === null || eveningStart === undefined || eveningStart === '' ? null : asMinutes(eveningStart);
  const evening = minutes !== null && Number.isFinite(minutes);
  return {
    startDay: evening ? 5 : 6, startTime: evening ? minutesToClock(minutes) : '00:00', endDay: 0, endTime: '24:00', holidays: true,
  };
}

/** → the window written in its canonical shape, or null when `raw` (an object or its JSON) is not a readable window. No range is judged here (see `validateWindow`). */
function normalizeWindow(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const startMin = clockToMinutes(value.startTime);
  const endMin = clockToMinutes(value.endTime);
  const day = (one) => (one === '' || one === null || one === undefined ? NaN : Number(one));
  const startDay = day(value.startDay);
  const endDay = day(value.endDay);
  if (startMin === null || endMin === null || !Number.isInteger(startDay) || !Number.isInteger(endDay)) return null;
  return {
    startDay, startTime: minutesToClock(startMin), endDay, endTime: minutesToClock(endMin), holidays: value.holidays === true || value.holidays === 1 || value.holidays === 'true',
  };
}

/** The window a resource row sells with: its own, else the legacy one of its evening switch (a row read before the migration, a bare resource of a test). */
function windowOf(resource) {
  const own = resource ? normalizeWindow(resource.hourlyWeekendWindow) : null;
  return own || legacyWindow(resource ? resource.hourlyEveningStart : null);
}

/** Rule 2 — `{ ok: true, value }` | `{ ok: false, message }`. */
function validateWindow(raw) {
  const w = normalizeWindow(raw);
  if (!w) return { ok: false, message: BAD_TIME };
  const start = clockToMinutes(w.startTime);
  const end = clockToMinutes(w.endTime);
  const dayOk = (d) => d >= 0 && d <= 6;
  if (!dayOk(w.startDay) || !dayOk(w.endDay)) return { ok: false, message: 'Jour invalide.' };
  if (start % STEP_MINUTES !== 0 || end % STEP_MINUTES !== 0 || start > DAY - STEP_MINUTES || end < STEP_MINUTES || end > DAY) return { ok: false, message: BAD_TIME };
  if (((w.endDay * DAY + end) - (w.startDay * DAY + start)) % WEEK === 0) return { ok: false, message: BAD_SPAN };
  return { ok: true, value: w };
}

/** Rule 3 — whether the slice starting at minute `t` of a weekday (0-6) lies inside `[start, end)` of the window. */
function inWindow(w, weekday, t) {
  const start = w.startDay * DAY + clockToMinutes(w.startTime);
  const end = w.endDay * DAY + clockToMinutes(w.endTime);
  const at = weekday * DAY + t;
  return start < end ? at >= start && at < end : at >= start || at < end;
}

/**
 * Rule 3 — the period of a slice starting at `start` (`HH:MM` or minutes) on `date`: `weekend` inside the window, all of a public holiday, and the eve of a public holiday from the window's
 * start time (a window starting at 00:00 has no eve); `week` otherwise. An unreadable date or window is `week`. The band is not this function's concern.
 */
function periodOf(date, start, window) {
  const match = ISO_DATE.exec(String(date || ''));
  const w = normalizeWindow(window);
  if (!match || !w) return 'week';
  const t = asMinutes(start);
  const weekday = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  if (inWindow(w, weekday, t)) return 'weekend';
  if (!w.holidays) return 'week';
  if (isPublicHoliday(date)) return 'weekend';
  const startMin = clockToMinutes(w.startTime);
  return startMin > 0 && t >= startMin && isEveOfPublicHoliday(date) ? 'weekend' : 'week';
}

/** The clock times (minutes of a day) at which the period of a day can change: where the window starts and ends. */
const edgesOf = (window) => {
  const w = normalizeWindow(window);
  return w ? [clockToMinutes(w.startTime), clockToMinutes(w.endTime)] : [];
};

const WORDS = Object.freeze({
  fr: {
    days: ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'],
    evening: 'soir',
    weekendName: 'Week-end',
    weekName: 'Semaine',
    colon: ' : ',
    from: (a, b) => `du ${a} au ${b}`,
    eve: (time) => (time ? `, et les jours fériés (dès ${time} la veille)` : ', et les jours fériés'),
    andHolidays: ' et jours fériés',
    exceptHolidays: ', hors jours fériés',
    exceptHolidaysEve: ', hors jours fériés et leur veille',
    day: 'en journée',
    nightBand: 'en soirée',
    before: (time) => `avant ${time}`,
    weekDayFixed: (before) => `du lundi au vendredi${before ? ` ${before}` : ' en journée'}`,
    weekEveningFixed: 'du lundi au jeudi en soirée',
    outside: (span) => `hors week-end (${span})`,
    weekUse: ' Utilisable le week-end avec un supplément.',
    weekendUse: ' Utilisable tous les jours.',
  },
  en: {
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    evening: 'evening',
    weekendName: 'Weekend',
    weekName: 'Week',
    colon: ': ',
    from: (a, b) => `from ${a} to ${b}`,
    eve: (time) => (time ? `, and public holidays (from ${time} the day before)` : ', and public holidays'),
    andHolidays: ' and public holidays',
    exceptHolidays: ', public holidays excepted',
    exceptHolidaysEve: ', public holidays and their eves excepted',
    day: 'during the day',
    nightBand: 'in the evening',
    before: (time) => `before ${time}`,
    weekDayFixed: (before) => `Monday to Friday${before ? ` ${before}` : ' during the day'}`,
    weekEveningFixed: 'Monday to Thursday in the evening',
    outside: (span) => `outside the weekend (${span})`,
    weekUse: ' Usable at the weekend with a supplement.',
    weekendUse: ' Usable every day.',
  },
});

/**
 * Rule 12 — every sentence about the window, from the one place. Without `band`/`period` it is the editor line (« Week-end : du vendredi 17:00 au dimanche soir, et les jours fériés (dès 17:00 la
 * veille). »); with a `band` (`day` | `evening`) and a `period` (`week` | `weekend`) it is the hint a voucher shows for that period and band. `eveningStart` (`HH:MM` or minutes, optional) tells
 * whether the window starts before the evening switch, which changes how a week day band is said. FR by default, `lang: 'en'` for the public pages.
 */
function weekendWindowText(window, { lang = 'fr', band = null, period = null, eveningStart = null } = {}) {
  const w = normalizeWindow(window);
  if (!w) return '';
  const words = WORDS[lang === 'en' ? 'en' : 'fr'];
  const startMin = clockToMinutes(w.startTime);
  const endMin = clockToMinutes(w.endTime);
  const startWord = startMin === 0 ? words.days[w.startDay] : `${words.days[w.startDay]} ${w.startTime}`;
  const endWord = endMin === DAY ? `${words.days[w.endDay]} ${words.evening}` : `${words.days[w.endDay]} ${w.endTime}`;
  const span = words.from(startWord, endWord);
  if (!band || !period) return `${words.weekendName}${words.colon}${span}${w.holidays ? words.eve(startMin > 0 ? w.startTime : null) : ''}.`;
  if (period === 'weekend') {
    return `${words.weekendName}${words.colon}${span}${w.holidays ? words.andHolidays : ''}, ${band === 'evening' ? words.nightBand : words.day}.${words.weekendUse}`;
  }
  const evening = eveningStart === null || eveningStart === undefined || eveningStart === '' ? null : asMinutes(eveningStart);
  // The ordinary shape — Friday to the end of Sunday — gets the plain « Monday to Friday » wording; any other window is told by its span.
  const friToSun = w.startDay === 5 && w.endDay === 0 && endMin === DAY;
  let body;
  if (band === 'evening') {
    body = friToSun && (evening === null || startMin <= evening) ? words.weekEveningFixed : `${words.nightBand}, ${words.outside(span)}`;
    return `${words.weekName}${words.colon}${body}${w.holidays ? words.exceptHolidaysEve : ''}.${words.weekUse}`;
  }
  if (friToSun) body = words.weekDayFixed(startMin > 0 && (evening === null || startMin < evening) ? words.before(w.startTime) : null);
  else body = `${words.day}, ${words.outside(span)}`;
  // The eve of a holiday is weekend from the window's start: when that start falls in the day band, the day hint names the eve too.
  const eveInDay = startMin > 0 && (evening === null || startMin < evening);
  const holidaysWords = eveInDay ? words.exceptHolidaysEve : words.exceptHolidays;
  return `${words.weekName}${words.colon}${body}${w.holidays ? holidaysWords : ''}.${words.weekUse}`;
}

/**
 * What the resource editor shows for a window (rules 11-12): the window itself (`raw`, or the legacy one of `eveningStart` when none is set yet), its sentence, and the refusal under the field when it is not acceptable.
 * → `{ window, text, error }`.
 */
function describeWindow(raw, eveningStart = null) {
  const given = raw !== null && raw !== undefined && raw !== '';
  const window = given ? normalizeWindow(raw) : legacyWindow(eveningStart);
  if (given) {
    const verdict = validateWindow(raw);
    if (!verdict.ok) return { window, text: '', error: verdict.message };
  }
  return { window, text: weekendWindowText(window, { eveningStart }), error: null };
}

const SCALARS = new Set(['string', 'number', 'boolean']);
const isScalar = (value) => value === null || value === undefined || SCALARS.has(typeof value);

/** The editor's call (rules 11-12) as the route answers it: a body of the wrong shape is a 400, anything else `describeWindow`'s answer. → `{ status, body }`. */
function describeRequest(body) {
  const asked = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  const window = asked ? asked.hourlyWeekendWindow : undefined;
  const windowOk = window === undefined || window === null || (typeof window === 'object' && !Array.isArray(window) && Object.values(window).every(isScalar));
  if (!asked || !windowOk || !isScalar(asked.hourlyEveningStart)) return { status: 400, body: { error: 'Demande invalide.' } };
  return { status: 200, body: describeWindow(window, asked.hourlyEveningStart || null) };
}

module.exports = {
  BAD_TIME, BAD_SPAN, clockToMinutes, minutesToClock, isPublicHoliday, isEveOfPublicHoliday, legacyWindow, normalizeWindow, windowOf, validateWindow, describeWindow, describeRequest, periodOf, edgesOf, weekendWindowText,
};
