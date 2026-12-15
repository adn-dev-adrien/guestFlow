// SQLite's datetime('now') writes `YYYY-MM-DD HH:MM:SS` in UTC with no zone marker; Date.parse would
// read that as local time.
function parseTimestampMs(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(text) ? `${text.replace(' ', 'T')}Z` : text;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

// In production Qonto returns `expiration_date: "0001-01-01T00:00:00Z"` (Go's zero time) for links that
// have no expiry. Read as a date, that is two thousand years in the past: every link would be retired on
// the first pass and payment detection would silently stop. Anything at or before the Unix epoch is that
// sentinel, i.e. "no known expiry".
function knownExpiryMs(expiresAt) {
  const ms = parseTimestampMs(expiresAt);
  return ms != null && ms > 0 ? ms : null;
}

module.exports = { parseTimestampMs, knownExpiryMs };
