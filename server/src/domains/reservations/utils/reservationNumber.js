/**
 * Reservation number generation (specs/reservations/reservation-number-and-search.md §3).
 *
 * Human-readable identifier for `kind = 'reservation'` rows, format `AAAAMM###` (year + month + a
 * per-month counter, NO separators) — an INDEPENDENT sequence (it scans `reservationNumber`, never
 * `devisNumber`). Pure helpers: they take the `db` handle (so the model and tests share one
 * implementation) and never assume a clock — `now` is injectable. Generation does NOT write;
 * `assignReservationNumberIfMissing` is the only writer here.
 */

const reservationNumberModel = require('../models/reservationNumberModel');

function pad2(n) { return String(n).padStart(2, '0'); }

// `AAAAMM` prefix for a date (6 digits, no separators). Accepts a Date (live generation, local month —
// matching generateDevisNumber) or a stored ISO/SQLite string like `2026-06-18 12:30:00` (backfill),
// whose leading `YYYY-MM` is sliced verbatim to avoid cross-engine `new Date('… …')` parsing quirks.
function monthPrefix(date) {
  if (typeof date === 'string') {
    const m = date.match(/^(\d{4})-(\d{2})/);
    if (m) return `${m[1]}${m[2]}`;
  }
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}`;
}

// Next free `AAAAMM###` for a month prefix: max existing counter + 1, zero-padded to 3 digits. The
// counter is the all-digit suffix after the 6-digit prefix; operator numbers that do not fit that shape
// are ignored. Every row that carries a number counts, whatever its kind: a cancelled stay KEEPS its
// number (kind = 'cancelled') and the unique index covers it, so skipping it handed the same number out
// again and every creation failed until the month changed (specs/reservations/reservation-number-and-search.md
// rule 13). The max is numeric, not lexical, so a 1000th stay of the month still follows the 999th.
function nextNumberForPrefix(db, prefix) {
  const rows = reservationNumberModel.listReservationsByReservationNumber(db, `${prefix}%`);
  let max = 0;
  for (const { reservationNumber } of rows) {
    const counter = String(reservationNumber).slice(prefix.length);
    if (!/^\d+$/.test(counter)) continue;
    max = Math.max(max, parseInt(counter, 10));
  }
  // Rule 18 — a number retired by a deleted stay is never handed out again: numbers may have gaps, not repeats. A minimal test schema
  // without the table has nothing retired.
  try {
    const retired = reservationNumberModel.findReservationNumberRetiredByPrefix(db, prefix);
    if (retired) max = Math.max(max, Number(retired.lastIncrement));
  } catch { /* no retired-numbers table */ }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

// Live generation for "now" (or an injected date). Used at reservation creation + devis→reservation
// conversion when the row has no number yet.
function generateReservationNumber(db, { now } = {}) {
  return nextNumberForPrefix(db, monthPrefix(now || new Date()));
}

// Assign a generated number to a kind='reservation' row that lacks one. No-op when the column is
// absent (minimal test schemas), the row is a devis, or it already has a number. The single helper
// every "side" insert path (iCal import, devis→reservation conversion) calls so EVERY reservation
// ends up numbered — not just those created through the main form. Returns true if it assigned one.
function assignReservationNumberIfMissing(db, reservationId) {
  let hasCol;
  try { hasCol = reservationNumberModel.pragmaTableInfo(db).some((c) => c.name === 'reservationNumber'); }
  catch { return false; }
  if (!hasCol) return false;
  const row = reservationNumberModel.findReservationsById(db, reservationId);
  if (!row || row.kind !== 'reservation' || row.reservationNumber) return false;
  reservationNumberModel.updateReservationsReservationNumber(db, generateReservationNumber(db), reservationId);
  return true;
}

module.exports = {
  monthPrefix,
  nextNumberForPrefix,
  generateReservationNumber,
  assignReservationNumberIfMissing,
};
