/**
 * Settling a tourist tax that fell after it was collected (owner decision D-L2-12, 2026-12-10;
 * specs/accounting/accounting-books-the-money-collected.md rule 19).
 *
 * The tax a stay collected stays on the tax account (46710000) until something moves it. When the stay's tax FALLS (a party corrected after
 * payment) and an entry still to come will carry the difference (an arrival or end-of-stay complement not collected yet, rule 19), nothing
 * is written now. When none will, the day of the change writes a ZERO-MONEY entry: debit 46710000, credit the stay's revenue, dated that
 * day and stored (`tourist_tax_fall_entries`) so a later read never moves it, nor lands it in a month already exported. A tax that rises
 * again, or a refund that gave the over-collection back, writes the mirror entry (a negative amount) until what was settled is undone.
 *
 * The same module answers what a refund line « Taxe de séjour » absorbs of the over-collection the day it is made (utils/touristTaxFall).
 */

const { readComplementPaidSplit } = require('./complementPaidSplit');
const { todayIso } = require('./localDate');
const { readingOf, hasFallTable } = require('./touristTaxFall');
const { parsePaidSplit } = require('./installmentPaidSplit');
const { toCents: cents } = require('./pricing/money');

const nz = (value) => (value == null ? 0 : Number(value));
const one = (db, sql, id) => { try { return db.prepare(sql).get(Number(id)); } catch { return null; } };

/**
 * What the stay's collected entries hold on the tax account before its refunds and settled falls, in cents; null when the stay is read another
 * way (an adjusted complement, a solde whose contribs were never captured, a paid installment with no frozen split): nothing is settled for it.
 * A stay on an installment plan holds what each paid installment froze (`reservation_installments.paidSplit`, the tax of the plan's own share).
 */
function collectedCents(db, row) {
  let held = 0;
  const plan = (() => {
    try { return db.prepare('SELECT paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(Number(row.id)); } catch { return []; }
  })();
  if (plan.length > 0) {
    for (const installment of plan) {
      if (Number(installment.paid || 0) !== 1) continue;
      const split = parsePaidSplit(installment.paidSplit);
      if (!split) return null;
      held += split.taxCents;
    }
  } else if (Number(row.balancePaid || 0) === 1 && Number(row.balancePaidCash || 0) === 0) {
    if (row.touristTaxSoldeContribTtc == null) return null;
    held += cents(nz(row.touristTaxAcompteContribTtc) + nz(row.touristTaxSoldeContribTtc));
  }
  if (Number(row.complementPaid || 0) === 1 && Number(row.complementPaidCash || 0) === 0 && Number(row.complementAmount || 0) > 0) {
    const split = readComplementPaidSplit(row);
    if (!split) return null;
    held += split.taxCents;
  }
  return held;
}

// An entry still to come carries the fall itself: the arrival complement not collected yet. An entry already collected never moves (an end-of-stay
// complement is not netted either: the fall is a dated entry of its own).
function fallRidesALaterEntry(row) {
  return Number(row.complementAmount || 0) > 0 && Number(row.complementPaid || 0) !== 1;
}

/**
 * The over-collection a refund « Taxe de séjour » made now can give back, in cents: what the entries hold (refunds already made counted, in every
 * means, the caisse interne too; falls settled by a zero-money entry NOT counted: the refund undoes those) above the tax the stay declares.
 */
function overCollectionCents(db, reservationId) {
  const row = one(db, 'SELECT * FROM reservations WHERE id = ?', reservationId);
  if (!row || row.kind !== 'reservation') return 0;
  const reading = readingOf(db, reservationId);
  if (!reading) return 0;
  const held = collectedCents(db, row);
  if (held == null) return 0;
  return Math.max(0, held - reading.refundedAllCents - reading.declaredCents);
}

/**
 * Writes the zero-money entry the day of a change when the stay's entries hold more tax than it declares and no entry to come will net it
 * (or the mirror entry when a settled fall no longer holds). Idempotent: the settled falls are part of what the books hold.
 * @returns {number|null} the amount written, in cents, or null
 */
function settleTaxFall(db, reservationId, { today = todayIso() } = {}) {
  if (!hasFallTable(db)) return null;
  const row = one(db, 'SELECT * FROM reservations WHERE id = ?', reservationId);
  if (!row || row.kind !== 'reservation') return null;
  const reading = readingOf(db, reservationId);
  const held = collectedCents(db, row);
  if (!reading || held == null) return null;
  const excess = held - reading.refundedBookCents - reading.fallBookedCents - reading.declaredCents;
  let amount = 0;
  if (excess > 0 && !fallRidesALaterEntry(row)) amount = excess;
  else if (excess < 0 && reading.fallBookedCents > 0) amount = -Math.min(-excess, reading.fallBookedCents);
  if (amount === 0) return null;
  db.prepare('INSERT INTO tourist_tax_fall_entries (reservationId, entryDate, amountCents) VALUES (?, ?, ?)').run(Number(reservationId), today, amount);
  return amount;
}

/**
 * How much of a refund line « Taxe de séjour » of `amountCents`, made now, gives back the over-collection and so frees no night. Stored with the line.
 */
function absorbedOnRefund(db, reservationId, amountCents) {
  return Math.max(0, Math.min(Number(amountCents) || 0, overCollectionCents(db, reservationId)));
}

module.exports = { collectedCents, settleTaxFall, absorbedOnRefund, overCollectionCents };
