/**
 * Calendar day of a stored date (specs/accounting/qonto-bank-reconciliation.md rule 40).
 *
 * Qonto settles credits at an instant in UTC (`2026-10-22T22:30:00.000Z`); the operator lives on
 * Paris time, where that credit is the 23rd. Instants are read in Europe/Paris, plain `YYYY-MM-DD`
 * values (reservation dates) pass through untouched.
 */
const PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/;
// SQLite's `datetime('now')` (« 2026-10-26 23:30:00 ») is an instant in UTC with neither a `T` nor a zone.
const SQLITE_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;

function day(value) {
  const text = String(value == null ? '' : value);
  if (INSTANT.test(text)) {
    const at = new Date(text);
    if (!Number.isNaN(at.getTime())) return PARIS.format(at);
  }
  if (SQLITE_UTC.test(text)) {
    const at = new Date(`${text.replace(' ', 'T')}${text.length === 16 ? ':00' : ''}Z`);
    if (!Number.isNaN(at.getTime())) return PARIS.format(at);
  }
  const s = text.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

const OFFSET = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset', year: 'numeric' });

/** The offset of Europe/Paris at an instant, in minutes east of UTC (+60 in winter, +120 in summer). */
function parisOffsetMinutes(at) {
  const part = OFFSET.formatToParts(at).find((p) => p.type === 'timeZoneName');
  const found = part ? /GMT([+-])(\d{2}):(\d{2})/.exec(part.value) : null;
  if (!found) return 0;
  return (found[1] === '-' ? -1 : 1) * (Number(found[2]) * 60 + Number(found[3]));
}

/** An instant as ISO 8601 with its Paris offset: `2026-12-01T07:00:50+01:00`. */
function parisIso(value) {
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  const offset = parisOffsetMinutes(at);
  const local = new Date(at.getTime() + offset * 60000).toISOString().slice(0, 19);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** The Paris month (`YYYY-MM`) of an instant. */
const parisMonthOf = (value) => { const d = day(value); return d ? d.slice(0, 7) : null; };

/** The instant Paris midnight of `YYYY-MM-DD` is, DST-correct. */
function parisMidnight(isoDay) {
  const [y, m, d] = isoDay.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let at = guess - parisOffsetMinutes(new Date(guess)) * 60000;
  at = guess - parisOffsetMinutes(new Date(at)) * 60000;
  return new Date(at);
}

/** The month `YYYY-MM` as instants: [start, end) in Paris time, and its first and last Paris days. */
function parisMonthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: parisMidnight(first), end: parisMidnight(next), firstDay: first, lastDay: `${month}-${String(lastDay).padStart(2, '0')}` };
}

module.exports = { day, parisIso, parisMonthOf, parisMonthBounds, parisOffsetMinutes };
