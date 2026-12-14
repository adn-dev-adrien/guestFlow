/**
 * The tourist tax a stay's END-OF-STAY complement carries (specs/accounting/accounting-books-the-money-collected.md rules 13 and 19, round 4 tourist-tax-e2).
 *
 * A guest added after the arrival complement was collected, or a tax that rose then, is claimed at check-out on the line « Ajouté après l'encaissement du
 * complément d'arrivée » (`arrivalComplementExcess`). That line is made of the tax rise and, when guests were added, of their supplement; the journal books its
 * tax part on the tax account and the rest on the accommodation, and the settlement of a risen tax (`touristTaxFallBooking`) leaves to it what it carries.
 */

const { toCents: cents } = require('../../../shared/money');
const { readComplementPaidSplit } = require('../../reservations/utils/complementPaidSplit');
const { ARRIVAL_COMPLEMENT_EXCESS_KEY } = require('./pricing/settlement');

const nz = (value) => (value == null ? 0 : Number(value));

/** What the end-of-stay complement claims on the excess line, in cents. */
function excessLineCents(detailRaw) {
  let lines = [];
  if (Array.isArray(detailRaw)) lines = detailRaw;
  else if (detailRaw) { try { const parsed = JSON.parse(detailRaw); if (Array.isArray(parsed)) lines = parsed; } catch { lines = []; } }
  return lines.reduce((sum, line) => (line && line.key === ARRIVAL_COMPLEMENT_EXCESS_KEY ? sum + Math.max(0, cents(line.amount)) : sum), 0);
}

/**
 * The tax the pre-arrival entries captured, in cents, signed: what a paid solde froze (its acompte share included) and the tax part of a collected
 * arrival complement (negative when a fall was netted there). Null when the stay holds neither.
 */
function collectedTaxCents(row) {
  let held = null;
  if (Number(row.balancePaid || 0) === 1 && row.touristTaxSoldeContribTtc != null) held = cents(nz(row.touristTaxAcompteContribTtc) + nz(row.touristTaxSoldeContribTtc));
  if (Number(row.complementPaid || 0) === 1 && Number(row.complementAmount || 0) > 0) {
    const split = readComplementPaidSplit(row);
    if (split) held = (held || 0) + split.taxCents;
  }
  return held;
}

/**
 * The part of the end-of-stay excess line that is tourist tax, in cents: the rise of the tax beyond what the entries before it hold and what a zero-money
 * entry already settled, bounded by the line.
 * @param {object} row                 the stay (columns of `reservations`)
 * @param {number} settledRiseCents    the rise a zero-money entry settled already
 */
function endOfStayTaxCents(row, settledRiseCents = 0) {
  const line = excessLineCents(row.endOfStayComplementDetail);
  if (line <= 0) return 0;
  const held = collectedTaxCents(row);
  if (held == null) return 0;
  return Math.max(0, Math.min(line, cents(row.touristTaxTotal) - held - settledRiseCents));
}

module.exports = { excessLineCents, collectedTaxCents, endOfStayTaxCents };
