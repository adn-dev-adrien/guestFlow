/**
 * The tourist tax of a stay as the books and the declaration read it after a refund or a party change
 * (specs/accounting/accounting-books-the-money-collected.md rule 19, specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 17,
 * owner decisions D-L2-12 and the pass 3 of round 3, 2026-12-10).
 *
 * ONE definition, read by the journal and by the declaration:
 *
 *   - A refund line « Taxe de séjour » first gives back the OVER-COLLECTION (what the stay's entries hold above the tax it owes); only what is
 *     left of it frees nights. How much of a refund line was absorbed is written with the line, the day it is made
 *     (`reservation_refund_lines.taxAbsorbedCents`): a party changed afterwards never re-reads it.
 *   - The tax declared is the stay's tax over the nights that were not freed: `declaredCents`.
 *   - What the books must hold is that figure: the signed fall an entry books is `fallCents` (never positive), net of what the refunds
 *     already debited and of what a zero-money entry already settled (`tourist_tax_fall_entries`).
 *
 * Pure arithmetic in cents, plus the readers of the refund lines and of the settled falls.
 */

const { scopeSql, refundLinesTotalSql } = require('./pricing/refunds/register');
const taxReads = require('../models/touristTaxReadsModel');
const { toCents: cents } = require('../../../shared/money');
const { nightsBetween: nightsOf } = require('../../../shared/dateDays');

const columnMemo = new WeakMap();
function hasColumn(db, table, column) {
  const key = `${table}.${column}`;
  let known = columnMemo.get(db);
  if (!known) { known = new Map(); columnMemo.set(db, known); }
  if (!known.has(key)) {
    let present = false;
    try { present = taxReads.tableColumns(db, table).some((c) => c.name === column); } catch { present = false; }
    known.set(key, present);
  }
  return known.get(key);
}

// Under a euro: the cents of a tax that moved, never the over-collection of a party corrected (D-L2-13).
const SLACK_LIMIT_CENTS = 100;

const hasFallTable = (db) => hasColumn(db, 'tourist_tax_fall_entries', 'amountCents');

// specs/payments/reservation-refunds.md rules 30-31 — the nights a refunded tax frees, read from the refunded AMOUNT: the quantities stored on
// the refund lines are rounded (unit price to the cent, quantity to 4 decimals), so a full refund of 11,00 € over 3 nights reads 2.9973. A night
// is freed once its share of the tax is wholly refunded; a full refund frees every night. The tolerance is that rounding, never half a night.
// Round 4 third pass (accounting-export-e4, owner decision D-L2-13) — `slack` is the cents of over-collection a refund line absorbed (under a euro): they were taken
// back already (a settled fall), so they never retain a night: a refund of one night's tax frees it though 6 cents of it were absorbed.
function wholeNightsFreed(freedQuantity, freedAmount, nights, slack = 0) {
  const quantity = Number(freedQuantity || 0);
  const amount = Number(freedAmount || 0);
  if (!(nights > 0) || !(quantity > 0)) return 0;
  const tolerance = amount > 0 ? (nights * 0.005 * quantity + Number(slack || 0) * quantity) / amount : 0;
  return Math.min(nights, Math.floor(quantity + tolerance + 1e-9));
}

/**
 * The refund lines « Taxe de séjour » of a stay that FREE nights, the declaration's scope (cash refunds included): their quantity and amount
 * less what each absorbed of the over-collection. `{ quantity, amount }` in nights and euros.
 */
function freedReading(db, reservationId) {
  const absorbed = hasColumn(db, 'reservation_refund_lines', 'taxAbsorbedCents') ? 'COALESCE(rl.taxAbsorbedCents, 0)' : '0';
  let rows;
  try {
    rows = taxReads.refundLinesFreeingNights(db, absorbed, scopeSql('commune', 'withCash', 'rf.method'), reservationId);
  } catch { return { quantity: 0, amount: 0, slack: 0 }; }
  let quantity = 0;
  let amountCents = 0;
  let slackCents = 0;
  for (const row of rows) {
    const lineCents = cents(row.amountTtc);
    const absorbed = Number(row.absorbed || 0);
    const kept = Math.max(0, lineCents - absorbed);
    quantity += lineCents > 0 ? Number(row.quantity) * (kept / lineCents) : Number(row.quantity);
    amountCents += kept;
    if (kept > 0 && absorbed > 0 && absorbed < SLACK_LIMIT_CENTS) slackCents += absorbed;
  }
  return { quantity, amount: amountCents / 100, slack: slackCents / 100 };
}

/** The tax a stay declares: its total over the nights no refund freed, to the cent (the declaration's own pro rata). */
function declaredCents(totalCents, nights, freed) {
  const free = wholeNightsFreed(freed.quantity, freed.amount, nights, freed.slack);
  return nights > 0 ? Math.round(totalCents * ((nights - free) / nights)) : totalCents;
}

/**
 * What the refunds gave back on the books and what the zero-money entries settled, in cents (book scope: the caisse interne is off the books).
 * `refundedAllCents` is the commune's reading of the same refunds, every means counted: what a refund « Taxe de séjour » made in the caisse interne
 * gave back too (round 4 tourist-tax-e5: the over-collection exists whatever the method, only the books follow their own scope).
 */
function booksReading(db, reservationId) {
  const id = Number(reservationId);
  let refundedBookCents = 0;
  let refundedAllCents = 0;
  try {
    refundedBookCents = cents(taxReads.refundLinesTotal(db, refundLinesTotalSql('journal', 'book', "rl.bucket = 'touristTax'", '?'), id).total);
    refundedAllCents = cents(taxReads.refundLinesTotal(db, refundLinesTotalSql('commune', 'withCash', "rl.bucket = 'touristTax'", '?'), id).total);
  } catch { refundedBookCents = 0; refundedAllCents = 0; }
  let fallBookedCents = 0;
  if (hasFallTable(db)) {
    fallBookedCents = Number(taxReads.fallBookedTotal(db, id).total || 0);
  }
  return { refundedBookCents, refundedAllCents, fallBookedCents };
}

/**
 * What refunds on the trop-perçu (a free line of a refund opened on the overpayment, no register key) gave back on the books, per poste, in cents:
 * the paid solde still captured it, so what rises back is owed again by the arrival complement (loop dec3 tourist-tax-1). A register refund of the
 * tax (a keyed line that frees nights) is not that.
 */
function overpaymentGivenBackCents(db, reservationId) {
  const out = {};
  for (const bucket of ['accommodation', 'options', 'resources', 'touristTax']) {
    try {
      out[bucket] = Math.max(0, cents(taxReads.refundLinesTotal(db, refundLinesTotalSql('journal', 'book', `rl.bucket = '${bucket}' AND rl.lineKey IS NULL AND rf.origin = 'overpayment'`, '?'), Number(reservationId)).total));
    } catch { out[bucket] = 0; }
  }
  return out;
}

const overpaymentTaxGivenCents = (db, reservationId) => overpaymentGivenBackCents(db, reservationId).touristTax;

/** Everything the journal and the declaration read of a stay's tax: total, nights, what the refunds freed and gave back, what a zero-money entry settled. */
function readingOf(db, reservationId) {
  const stay = taxReads.stayTaxFacts(db, reservationId);
  if (!stay) return null;
  const totalCents = cents(stay.touristTaxTotal);
  const nights = nightsOf(stay.startDate, stay.endDate);
  const freed = freedReading(db, reservationId);
  const books = booksReading(db, reservationId);
  const declared = declaredCents(totalCents, nights, freed);
  const noNightCents = noNightOf(freed, totalCents, declared, nights);
  const noNightBookCents = wholeOnBooks(db, reservationId) ? Math.min(noNightCents, Math.max(0, books.refundedBookCents)) : 0;
  return {
    totalCents, nights, freed, ...books, declaredCents: declared, noNightCents, noNightBookCents,
    // What a zero-money entry settled of a RISE of the tax: the negative total, once the part of it that books the sub-night refunds (noNightBookCents) is taken out.
    riseSettledCents: Math.max(0, -(books.fallBookedCents + noNightBookCents)),
  };
}

// The tax of a stay is wholly on the books: nothing of it was collected in the caisse interne. A stay partly off the books has no whole-night reading to mirror (its books
// hold a share of the tax, refunded by the share of the line they carry): it keeps the scaled settlement of rule 23.
function wholeOnBooks(db, reservationId) {
  try {
    const row = taxReads.stayRow(db, reservationId);
    if (!row) return false;
    if (['depositPaidCash', 'balancePaidCash', 'complementPaidCash', 'endOfStayComplementPaidCash'].some((c) => Number(row[c] || 0) === 1)) return false;
    return !taxReads.hasInternalTender(db, reservationId);
  } catch { return true; }
}

/**
 * Round 4 third pass (accounting-export-e4, owner decision D-L2-13) — the part of the refunded tax that freed no whole night, in cents: the refunds' kept amount above
 * the value of the nights they freed (never pro rata of nights). The commune is declared the nights not freed, so the books are to hold exactly that: this part
 * is a reduction of revenue, not of the tax account. A cent per night of rounding is no part of it.
 */
function noNightOf(freed, totalCents, declared, nights) {
  const freedCents = Math.round(Number(freed.amount || 0) * 100);
  const left = freedCents - (totalCents - declared);
  return left > Math.max(0, nights) ? left : 0;
}

/**
 * The part of the declared tax the books are to hold, in cents, when what a paid solde captured (`nominalCents`) is only partly on the books
 * (`heldBooksCents`: a solde paid in the caisse interne, wholly or in part): the declared tax pro rata, as the commission of such a payment is
 * (round 4 tourist-tax-e3, accounting-books-the-money-collected rule 19). Nothing captured, nothing on the books to settle.
 */
function booksOfDeclared(declaredCents, nominalCents, heldBooksCents) {
  return nominalCents > 0 ? Math.round((declaredCents * heldBooksCents) / nominalCents) : 0;
}

/**
 * The signed amount the next entry of the stay books on the tax account (≤ 0): what the stay holds on the books once its refunds and its settled
 * falls are counted, above the tax it declares. `collectedCents` is what the entries booked before it hold; `nominalCents`, when the paid solde is only
 * partly on the books, is what it captured (the declared tax is then scaled to the share the books hold, `booksOfDeclared`).
 */
function fallCents(reading, collectedCents, nominalCents = null) {
  const declared = nominalCents == null ? reading.declaredCents : booksOfDeclared(reading.declaredCents, nominalCents, collectedCents);
  return Math.min(0, declared - collectedCents + reading.refundedBookCents + reading.fallBookedCents);
}

module.exports = { overpaymentGivenBackCents, overpaymentTaxGivenCents, hasColumn, hasFallTable, wholeNightsFreed, freedReading, declaredCents, booksReading, readingOf, fallCents, booksOfDeclared, nightsOf };
