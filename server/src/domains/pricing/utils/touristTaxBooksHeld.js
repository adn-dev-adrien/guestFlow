/**
 * The tourist tax a paid solde holds ON THE BOOKS (specs/accounting/accounting-books-the-money-collected.md rule 19, round 4 tourist-tax-e3).
 *
 * A solde captures the tax it collected (`touristTaxAcompteContribTtc` + `touristTaxSoldeContribTtc`), but only the part of the solde that reached the
 * books is on the tax account: a solde paid in the caisse interne holds none, a split payment holds the book share of its tenders. ONE helper, read by
 * the journal's complement entry (`legacyBucketSplit`, `complementPaidSplit`) and by the settlement of a fallen or risen tax (`touristTaxFallBooking`),
 * so none of them counts tax the books never held.
 */

const { bookedShareOf } = require('../../finance/utils/accounting/settlementBookShare');
const { parseParts } = require('../../payments/utils/paymentTenders');
const { toCents: cents } = require('../../../shared/money');

const nz = (value) => (value == null ? 0 : Number(value));

/** The share of the paid solde the books carry, from its settlements: 0 in the caisse interne, the book share of a split, 1 otherwise. */
function soldeBooksShareOf(row, settlements) {
  if (Number(row.balancePaidCash || 0) === 1) return 0;
  const share = bookedShareOf(settlements, 'balance', row);
  return Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 1;
}

/** The same, reading the stay's settlements and their tenders (a schema without them reads 1). */
function soldeBooksShare(db, row) {
  if (Number(row.balancePaidCash || 0) === 1) return 0;
  let settlements = [];
  try {
    const tenders = db.prepare(`SELECT settlementId, method, amountCents, internal, source, ref, label FROM payment_tenders
      WHERE settlementId IN (SELECT id FROM payment_settlements WHERE reservationId = ?) ORDER BY settlementId, position`).all(Number(row.id));
    settlements = db.prepare('SELECT * FROM payment_settlements WHERE reservationId = ? ORDER BY id').all(Number(row.id)).map((s) => ({
      ...s,
      parts: parseParts(s.parts),
      tenders: tenders.filter((t) => t.settlementId === s.id).map(({ settlementId, ...t }) => ({ ...t, internal: Number(t.internal) })),
    }));
  } catch { settlements = []; }
  return soldeBooksShareOf(row, settlements);
}

/** What the paid solde captured of the tax, in cents (null while its contribs were never captured). */
function soldeTaxCapturedCents(row) {
  if (row.touristTaxSoldeContribTtc == null) return null;
  return cents(nz(row.touristTaxAcompteContribTtc) + nz(row.touristTaxSoldeContribTtc));
}

/** What the books hold of it, in cents: the captured tax times the book share. */
const soldeTaxOnBooksCents = (capturedCents, share) => Math.round(capturedCents * share);

module.exports = { soldeBooksShareOf, soldeBooksShare, soldeTaxCapturedCents, soldeTaxOnBooksCents };
