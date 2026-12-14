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

const { readComplementPaidSplit, soldeCaptureTrusted } = require('../../reservations/utils/complementPaidSplit');
const { todayIso } = require('../../../shared/localDate');
const { readingOf, hasFallTable, booksOfDeclared } = require('./touristTaxFall');
const { parsePaidSplit } = require('../../payments/utils/installmentPaidSplit');
const { soldeBooksShare, soldeTaxCapturedCents, soldeTaxOnBooksCents } = require('./touristTaxBooksHeld');
const { endOfStayTaxCents, excessLineCents } = require('./touristTaxEndOfStay');
const { toCents: cents } = require('../../../shared/money');

const nz = (value) => (value == null ? 0 : Number(value));
const one = (db, sql, id) => { try { return db.prepare(sql).get(Number(id)); } catch { return null; } };

// What a zero-money entry settled already of a RISE of the tax, in cents.
function settledRiseOf(db, row) {
  const reading = readingOf(db, row.id);
  return reading ? reading.riseSettledCents : 0;
}

/**
 * What the stay's collected entries hold on the tax account before its refunds and settled falls, in cents, or null when the stay is read another way (an
 * adjusted complement, a solde whose contribs were never captured, a paid installment with no frozen split): nothing is settled for it.
 *   held      what the BOOKS hold: the tax a paid solde captured times the share of it on the books (round 4 tourist-tax-e3: none for a solde paid in the
 *             caisse interne, the book share of a split), plus the tax part of the collected complement (signed: a fall netted there is negative)
 *   all       the tax those collections captured in every means, the caisse interne too (the commune's reading, signed like `held`)
 *   nominal   the tax those collections captured, positive parts only, books or not: what the declared tax is scaled against
 *   ratioHeld the part of `nominal` the books hold
 *   settled   everything pre-arrival is collected (the solde paid, or every installment of the plan): only then can a tax that rose have no money to come
 * A stay on an installment plan holds what each paid installment froze (`reservation_installments.paidSplit`, the tax of the plan's own share).
 */
function collectedReading(db, row) {
  let held = 0;
  let nominal = 0;
  let ratioHeld = 0;
  let all = 0;
  let settled = false;
  const plan = (() => {
    try { return db.prepare('SELECT paid, paidSplit FROM reservation_installments WHERE reservationId = ?').all(Number(row.id)); } catch { return []; }
  })();
  if (plan.length > 0) {
    settled = true;
    for (const installment of plan) {
      if (Number(installment.paid || 0) !== 1) { settled = false; continue; }
      const split = parsePaidSplit(installment.paidSplit);
      if (!split) return null;
      held += split.taxCents;
      all += split.taxCents;
      nominal += split.taxCents;
      ratioHeld += split.taxCents;
    }
  } else if (Number(row.balancePaid || 0) === 1) {
    settled = true;
    const cashSolde = Number(row.balancePaidCash || 0) === 1;
    const captured = soldeTaxCapturedCents(row);
    if (captured == null && !cashSolde) return null;
    const onBooks = soldeTaxOnBooksCents(captured || 0, soldeBooksShare(db, row));
    held += onBooks;
    all += captured || 0;
    nominal += captured || 0;
    ratioHeld += onBooks;
  }
  if (Number(row.complementPaid || 0) === 1 && Number(row.complementAmount || 0) > 0) {
    const cashComplement = Number(row.complementPaidCash || 0) === 1;
    const split = readComplementPaidSplit(row);
    if (!split && !cashComplement) return null;
    const tax = split ? split.taxCents : 0;
    const onBooks = cashComplement ? 0 : tax;
    held += onBooks;
    all += tax;
    if (tax > 0) { nominal += tax; ratioHeld += onBooks; }
  }
  // Round 4 tourist-tax-e2 — the tax part of the end-of-stay complement: held once collected, carried (not settled now) while it is still to collect.
  const eosTax = endOfStayTaxCents(row, settledRiseOf(db, row));
  const eosPaid = Number(row.endOfStayComplementPaid || 0) === 1;
  if (eosPaid && eosTax > 0) {
    const onBooks = Number(row.endOfStayComplementPaidCash || 0) === 1 ? 0 : eosTax;
    held += onBooks;
    all += eosTax;
    nominal += eosTax;
    ratioHeld += onBooks;
  }
  return { held, all, nominal, ratioHeld, settled };
}

/** The tax the books are to hold of what the stay declares, in cents: the declared tax scaled to the share of what was collected that reached them. */
const booksDeclaredOf = (reading, collected) => booksOfDeclared(reading.declaredCents, collected.nominal, collected.ratioHeld);

// Round 4 tourist-tax-e2 — the end-of-stay complement still to collect claims the tax that rose after the arrival complement was collected (the excess line the
// quote reads from the stay as it stands: the stored complement may not be synced yet inside a save). What it will carry of `riseCents`, in cents.
function endOfStayToCarryCents(db, row, riseCents) {
  if (!(riseCents > 0) || Number(row.complementPaid || 0) !== 1 || Number(row.endOfStayComplementPaid || 0) === 1) return 0;
  try {
    const quote = require('../../reservations/utils/storedReservationQuote').quoteStoredReservation(db, row);
    return Math.min(riseCents, excessLineCents((quote.midStayExtrasLines || [])));
  } catch { return 0; }
}

// An entry still to come carries the change itself: the arrival complement not collected yet. An entry already collected never moves (an end-of-stay
// complement is not netted either: the fall is a dated entry of its own).
function fallRidesALaterEntry(row) {
  return Number(row.complementAmount || 0) > 0 && Number(row.complementPaid || 0) !== 1;
}

/**
 * The over-collection a refund « Taxe de séjour » made now can give back, in cents: what the stay collected in every means, the caisse interne too (refunds already made counted in every
 * means too; falls settled by a zero-money entry NOT counted: the refund undoes those) above the tax the stay declares.
 */
function overCollectionCents(db, reservationId) {
  const row = one(db, 'SELECT * FROM reservations WHERE id = ?', reservationId);
  if (!row || row.kind !== 'reservation') return 0;
  const reading = readingOf(db, reservationId);
  if (!reading) return 0;
  const collected = collectedReading(db, row);
  if (collected == null) return 0;
  // Commune scope on both sides (round 4 second pass, tourist-tax-e5): what was collected in every means above what is declared, refunds of every means counted.
  return Math.max(0, collected.all - reading.refundedAllCents - reading.declaredCents);
}

/**
 * Writes the zero-money entry the day of a change when the tax account of the stay does not hold what the stay declares and no entry to come will carry
 * the difference. Both signs (round 4 tourist-tax-e1):
 *   - it holds MORE (a tax that fell, a refund that gave the over-collection back): debit 46710000, credit the stay's revenue (D-L2-12);
 *   - it holds LESS (a tax that rose while the price fell, so no complement collects it): the exact mirror, credit 46710000, debit the revenue it was
 *     wrongly counted in — only once everything pre-arrival is collected (a solde still to pay will collect the new tax itself).
 * A settled fall is always mirrored back when it no longer holds. Idempotent: the settled entries are part of what the books hold.
 * `rises: false` leaves a rise to a later call: the fiche save settles it once the end-of-stay complement it may be carried by is synced.
 * @returns {number|null} the amount written, in cents (negative for a rise), or null
 */
function settleTaxFall(db, reservationId, { today = todayIso(), rises = true } = {}) {
  if (!hasFallTable(db)) return null;
  const row = one(db, 'SELECT * FROM reservations WHERE id = ?', reservationId);
  if (row && row.kind === 'cancelled') return unwindSubNight(db, reservationId, today);
  if (!row || row.kind !== 'reservation') return null;
  const reading = readingOf(db, reservationId);
  const collected = reading ? collectedReading(db, row) : null;
  if (!reading || collected == null) return null;
  const excess = collected.held - reading.refundedBookCents - reading.fallBookedCents - booksDeclaredOf(reading, collected);
  let amount = 0;
  if (excess > 0 && !fallRidesALaterEntry(row)) amount = excess;
  else if (excess < 0) {
    // What can be undone: a fall settled before, and the sub-night part of the refunds (D-L2-13) not mirrored yet (the negative total is taken to book it first).
    const undoable = Math.max(0, reading.fallBookedCents) + Math.max(0, reading.noNightBookCents - Math.max(0, -reading.fallBookedCents));
    const undo = Math.min(-excess, undoable);
    // A rise is the tax of the stay that grew beyond what the books hold: a refund that freed a night lowers what is declared, never what the stay owes.
    const riseOfTotal = Math.max(0, -(collected.held - reading.fallBookedCents - booksOfDeclared(reading.totalCents, collected.nominal, collected.ratioHeld)));
    const rise = Math.min(-excess - undo, riseOfTotal);
    const carried = fallRidesALaterEntry(row) || !collected.settled || (Number(row.balancePaid || 0) === 1 && !soldeCaptureTrusted(db, row));
    amount = -(undo + (carried || !rises ? 0 : Math.max(0, rise - endOfStayToCarryCents(db, row, rise))));
  }
  if (amount === 0) return null;
  writeToday(db, reservationId, today, amount);
  return amount;
}

// D-L2-13 — a cancelled stay has every sale reversed by its own avoirs: the revenue reduction a sub-night refund booked beforehand would be reversed twice, so it is undone.
function unwindSubNight(db, reservationId, today) {
  const reading = readingOf(db, reservationId);
  const mirrored = reading ? Math.min(reading.noNightBookCents, Math.max(0, -reading.fallBookedCents)) : 0;
  if (mirrored <= 0) return null;
  writeToday(db, reservationId, today, mirrored);
  return mirrored;
}

// Round 4 third pass (accounting-export-e5) — what a stay settles in one day is ONE entry: a party that goes 3 → 2 → 3 → 2 adults the same day writes 2,40 once, not
// +2,40 / −2,40 / +2,40. A day is never in an exported month, so the merge never rewrites one.
function writeToday(db, reservationId, today, amount) {
  const same = db.prepare('SELECT id, amountCents FROM tourist_tax_fall_entries WHERE reservationId = ? AND entryDate = ? ORDER BY id').all(Number(reservationId), today);
  if (same.length === 0) {
    db.prepare('INSERT INTO tourist_tax_fall_entries (reservationId, entryDate, amountCents) VALUES (?, ?, ?)').run(Number(reservationId), today, amount);
    return;
  }
  const total = same.reduce((sum, e) => sum + Number(e.amountCents), 0) + amount;
  same.slice(1).forEach((e) => db.prepare('DELETE FROM tourist_tax_fall_entries WHERE id = ?').run(e.id));
  if (total === 0) db.prepare('DELETE FROM tourist_tax_fall_entries WHERE id = ?').run(same[0].id);
  else db.prepare('UPDATE tourist_tax_fall_entries SET amountCents = ? WHERE id = ?').run(total, same[0].id);
}

/**
 * How much of a refund line « Taxe de séjour » of `amountCents`, made now, gives back the over-collection and so frees no night. Stored with the line.
 */
function absorbedOnRefund(db, reservationId, amountCents) {
  return Math.max(0, Math.min(Number(amountCents) || 0, overCollectionCents(db, reservationId)));
}

module.exports = { collectedReading, settleTaxFall, absorbedOnRefund, overCollectionCents };
