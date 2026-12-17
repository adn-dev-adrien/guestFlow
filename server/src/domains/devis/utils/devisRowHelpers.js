/**
 * Pure helpers shared by the devis model modules: the stored-timestamp format, the operator's day of a
 * `createdAt`, JSON-array columns, and the « a devis is always a direct sale » channel rule
 * (specs/devis/devis-extras-parity-and-price-lock.md rule 23).
 */

const { todayIso } = require('../../../shared/localDate');
const { bookingDayOf } = require('../../settings/utils/vatRegime');

/**
 * Now, in UTC, as `YYYY-MM-DD HH:MM:SS` matching SQLite's `datetime('now')` format. Used as
 * the explicit `createdAt` binding for INSERTs that should never end up with an empty
 * value (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.1 rule 1). A stored timestamp only: the
 * day a devis is dated or expires is the operator's, `todayIso()` / `createdDayOf()` (rule 23).
 */
function sqliteNow() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

// The operator's calendar day a stored UTC `createdAt` fell on; a blank one is a devis created now
// (specs/devis/devis-pdf-and-tourist-tax-fixes.md rule 23).
function createdDayOf(createdAt) {
  return bookingDayOf(createdAt) || todayIso();
}

// A JSON column read back as text → the array the client expects. Anything unparseable reads empty.
function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

// specs/devis/devis-extras-parity-and-price-lock.md rule 23 (owner, 2026-12-10) — a devis is always a direct sale: a body that names a platform channel is refused.
function devisChannelRefusal(payload) {
  if (payload && !isDirectLabel(payload.platform)) {
    return { error: 'Un devis se fait en vente directe.', status: 400, code: 'DEVIS_DIRECT_ONLY' };
  }
  return null;
}

// Rule 23 (D-L2-7) — « direct » and nothing else: a counts-as-direct channel (Lodgify) is no more a devis channel than a named platform.
function isDirectLabel(platform) {
  return platform == null || String(platform).trim() === '' || String(platform).trim().toLowerCase() === 'direct';
}

// A devis is read as direct (rule 23): a channel stored before the rule goes out as `direct` on every path the server builds itself
// (« Prolonger », a website request, the schedule, the conversion). The startup migration (`normalizeLegacyChannels`) makes the rows say it.
function devisChannelOf(platform) {
  return isDirectLabel(platform) ? platform : 'direct';
}

module.exports = { sqliteNow, createdDayOf, parseJsonArray, devisChannelRefusal, isDirectLabel, devisChannelOf };
