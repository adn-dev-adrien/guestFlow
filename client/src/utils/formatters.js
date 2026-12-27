/**
 * Shared display formatters (specs/design-system/design-system.md §3.7) — the ONLY place client code formats money
 * and dates for display. Role-based: pick the named role, never re-implement locally.
 *
 *   formatCurrency         12,50 € / 1 234,50 €   — rows, totals, any exact amount
 *   formatCurrencyRounded  1 235 €                — KPI tiles & chart labels (overview style)
 *   displayDate            10/07/2026             — plain date columns/fields
 *   displayDateShort       10 juil. 2026          — compact humanized (alert cards, dialogs)
 *   displayDateLong        10 juillet 2026        — prose-like contexts (SAS, notices)
 *   displayDateTime        10/07/2026 14:35       — timestamps (history, logs)
 *   formatAmountInput      7,20 / 1234,50         — an amount shown inside an editable money field
 *   formatPercent          15,5 % / 20 %          — a rate (commission, discount): one decimal at most, `digits` to widen
 *
 * Amounts use REGULAR spaces (grouping + before €) on purpose — not Intl's narrow no-break spaces —
 * so rendered strings stay greppable/assertable and match the app's historical output.
 */

export function formatCurrency(n) {
  if (n == null || n === '') return '—';
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  const rounded = Math.round(num * 100) / 100;
  const [int, dec] = Math.abs(rounded).toFixed(2).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded < 0 ? '-' : ''}${grouped},${dec} €`;
}

/** A quantity as shown: whole when it is, otherwise rounded to two decimals. */
export const displayQuantity = (value) => (Number.isInteger(value) ? value : Number(value.toFixed(2)));

/** An amount held in cents (absent or non-numeric reads as 0). */
export const formatCents = (cents) => formatCurrency((Number(cents) || 0) / 100);

// An amount inside an editable field: two decimals, a comma, no grouping and no « € », so the text
// reads as money and still parses back (specs/reservations/reservation-price-arithmetic.md rule 10).
export function formatAmountInput(n) {
  if (n == null || n === '') return '';
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  return (Math.round(num * 100) / 100).toFixed(2).replace('.', ',');
}

/** « 5 € », « 5,50 € » — no « ,00 » on a whole amount, the way the Options tab writes a price (server `emailAmount`). */
export const formatCurrencyCompact = (n) => formatCurrency(n).replace(/,00 €$/, ' €');

export function formatCurrencyRounded(n) {
  if (n == null || n === '') return '—';
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  const rounded = Math.round(num);
  const grouped = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded < 0 ? '-' : ''}${grouped} €`;
}

export function formatPercent(n, digits = 1) {
  if (n == null || n === '') return '—';
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  const scale = 10 ** digits;
  const rounded = Math.round(num * scale) / scale;
  return `${String(rounded).replace('.', ',')} %`;
}

/** « +28 % » / « −31 % » — a whole, signed percentage (the typographic minus, a space before the %). */
export function formatSignedPercent(n) {
  const num = Number(n);
  if (n == null || n === '' || !Number.isFinite(num)) return '—';
  const whole = Math.round(num);
  const sign = whole > 0 ? '+' : (whole < 0 ? '−' : '');
  return `${sign}${Math.abs(whole)} %`;
}

export function displayDate(d) {
  if (!d) return '—';
  // Some columns are datetimes (`cancelledAt`, `createdAt`), not plain days: keep the day part only,
  // like displayDateShort does. Without this the time bled into the day cell (« 19 16:22:55/08/2026 »).
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

/** « 24/12/2027 » for a one-day range, « 21/06/2027 → 27/06/2027 » otherwise. */
export function displayDateRange(start, end) {
  return !end || start === end ? displayDate(start) : `${displayDate(start)} → ${displayDate(end)}`;
}

export function displayDateShort(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** « mer. 2 déc. » — the weekday and day of a plain « YYYY-MM-DD ». */
export function displayWeekdayShort(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function displayDateLong(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

export function displayDateTime(iso) {
  if (!iso) return '';
  const d = new Date(String(iso).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * The server's local « YYYY-MM-DDTHH:MM » (already in the operator's zone, e.g. `createdAtParis`) read by splitting the
 * string — never through `Date`, which would move it by the browser's zone. « 28/11/2026 » / « 10:04 ».
 */
export function displayLocalDate(local) {
  return local ? displayDate(local) : '—';
}

export function displayLocalTime(local) {
  const time = String(local || '').slice(11, 16);
  return time || '';
}

/** A stored UTC timestamp as a coarse « il y a 2 h » (minutes, hours, days). Empty when there is none or it is unreadable. */
export function relativeFromNow(iso) {
  if (!iso) return '';
  const utc = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const d = new Date(utc);
  if (Number.isNaN(d.getTime())) return '';
  const deltaSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (deltaSec < 60) return 'il y a quelques instants';
  const min = Math.round(deltaSec / 60);
  if (min < 60) return `il y a ${min} min`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  return `il y a ${days} j`;
}

/** « 3 textes », « 1 texte »: the count and the word, an « s » from two (specs/tech/inte-performance.md rule 9). */
export function plural(n, word) {
  return `${n} ${word}${n > 1 ? 's' : ''}`;
}
