/**
 * One pass over the paid soldes whose captured tax the journal did not read before round 4 (specs/accounting/accounting-books-the-money-collected.md rule 29).
 *
 * A solde that GREW after its payment (the platform's statement typed after the payout, a pre-arrival line re-priced) no longer matched its captured
 * contribs, so its entry booked the LIVE tax (`total − added`) and followed every party change. The journal now reads the tax the contribs froze whether
 * or not the solde grew (rule 20), which would move an exported month and settle a fall the entry had already followed. So that the catch-up of such a
 * stay writes nothing and June stays byte-identical, the captured tax is recorded as the tax its entry booked: the live one.
 *
 * Idempotent: a stay whose frozen tax already is the live one is left alone; a reduced solde (rule 11), an installment plan, a tax riding the complement,
 * a stay with a settled fall, and a solde that never captured contribs are not touched.
 */
const { soldeCapturedCents } = require('../domains/reservations/utils/complementPaidSplit');
const { taxRidesTheComplement } = require('../domains/pricing/utils/touristTaxFreeze');
const { hasFallTable } = require('../domains/pricing/utils/touristTaxFall');
const { toCents: cents } = require('../shared/money');

const RESIDUE_TOLERANCE_CENTS = 2;
const nz = (value) => (value == null ? 0 : Number(value));

function runSoldeTaxRecaptureMigration(db) {
  const rows = db.prepare(`
    SELECT * FROM reservations
     WHERE balancePaid = 1 AND touristTaxSoldeContribTtc IS NOT NULL AND accommodationSoldeContribTtc IS NOT NULL
  `).all();
  const hasPlan = db.prepare('SELECT 1 FROM reservation_installments WHERE reservationId = ? LIMIT 1');
  const hasFall = hasFallTable(db) ? db.prepare('SELECT 1 FROM tourist_tax_fall_entries WHERE reservationId = ? LIMIT 1') : { get: () => null };
  const update = db.prepare('UPDATE reservations SET touristTaxSoldeContribTtc = ? WHERE id = ?');
  const touched = [];
  for (const row of rows) {
    if (hasPlan.get(row.id) || hasFall.get(row.id) || taxRidesTheComplement(db, row)) continue;
    const captured = soldeCapturedCents(db, row);
    // Only a solde that grew: the contribs fall short of it by more than the rounding the export absorbs.
    if (captured == null || cents(row.balanceAmount) - captured <= RESIDUE_TOLERANCE_CENTS) continue;
    const booked = Math.max(0, cents(row.touristTaxTotal) - cents(row.touristTaxAddedGuestsAmount));
    const solde = Math.max(0, booked - cents(nz(row.touristTaxAcompteContribTtc)));
    if (solde === cents(row.touristTaxSoldeContribTtc)) continue;
    update.run(solde / 100, row.id);
    touched.push(row.id);
  }
  return { migrated: touched };
}

module.exports = { runSoldeTaxRecaptureMigration };
