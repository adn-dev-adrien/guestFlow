/**
 * ISO-date day arithmetic (`YYYY-MM-DD` in, `YYYY-MM-DD` out). Each date is read as UTC midnight so
 * a day stays 24 h across the CET/CEST changes, whatever the server's time zone.
 */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(iso, n) {
  if (!ISO_DATE_RE.test(String(iso || ''))) throw new Error(`INVALID_ISO_DATE:${iso}`);
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(n));
  return d.toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` + `months` calendar months; a day the target month lacks falls on its last day (31 Jan + 1 → 28 Feb). */
function addMonthsIso(iso, months) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + Number(months), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function formatDate(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function addDaysToIsoDate(isoDate, daysDelta) {
  const date = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + Number(daysDelta || 0));
  return formatDate(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Whole nights between two ISO dates (UTC midnight diff, never negative); 0 when either is missing or invalid. */
function nightsBetween(startDate, endDate) {
  const ms = new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.round(ms / 86400000));
}

module.exports = { addDays, addMonthsIso, addDaysToIsoDate, formatDate, nightsBetween };
