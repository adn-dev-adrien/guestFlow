/**
 * The gap lines of an arrival complement the operator offers (specs/sas/offer-whole-complement.md rules 1, 6, 10-12). Pure.
 *
 *   isOfferableGapLine(line)                      → whether a detail line of the complement is a gap the operator may offer
 *   offeredGapCents(detail, keys)                 → what the offered keys take off the complement, in cents
 *   overrideAfterOfferedGaps({ auto, detail, keys }) → the adjusted arrival amount, or null when no offered key names a line
 *   sanitiseGapKeys(value)                        → the keys of a request, or undefined when it names none (`undefined` = leave as is)
 */
const { toCents } = require('../../../shared/money');

const GAP_KEY = /^gap:[A-Za-z0-9:_-]+$/;
// A closed plan's rest is not a gap of the auto-complement (rule 12 of arrival-complement-gap-lines): never offered.
const NEVER = new Set(['gap:planTax']);
// Rule 6 — what the tooltip of a tourist tax with no toggle says.
const TAX_DUE_REASON = 'Taxe de séjour due : non offrable';
const isTaxLine = (line) => Boolean(line) && (line.kind === 'gapTax' || line.kind === 'tax');

/**
 * A gap line is offerable unless it is a tourist tax the added people do not explain (rule 6): that one is reversed to the commune.
 * The added people's lines are offered through their removal (`addedGuests: true`), never by key.
 */
function isOfferableGapLine(line) {
  if (!line || !GAP_KEY.test(String(line.key || '')) || NEVER.has(line.key)) return false;
  if (line.kind === 'gapTax') return line.addedGuests === true;
  return true;
}

const byKeyOnly = (line) => isOfferableGapLine(line) && line.addedGuests !== true;

function offeredGapCents(detail, keys) {
  const wanted = new Set(keys || []);
  return (detail || []).filter((line) => byKeyOnly(line) && wanted.has(line.key)).reduce((sum, line) => sum + toCents(line.amount), 0);
}

function overrideAfterOfferedGaps({ auto, detail, keys }) {
  const taken = offeredGapCents(detail, keys);
  if (taken <= 0) return null;
  return Math.max(0, toCents(auto) - taken) / 100;
}

function sanitiseGapKeys(value) {
  if (!Array.isArray(value)) return undefined;
  return [...new Set(value.map(String).filter((key) => GAP_KEY.test(key) && !NEVER.has(key)))];
}

module.exports = { TAX_DUE_REASON, isTaxLine, isOfferableGapLine, offeredGapCents, overrideAfterOfferedGaps, sanitiseGapKeys };
