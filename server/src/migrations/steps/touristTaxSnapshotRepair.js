/**
 * The every-boot catch-up of the two tourist-tax stamps of a platform stay (specs/tourist-tax/per-platform-tourist-tax-three-way.md
 * rule 6, specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3; specs/tech/architecture-boundaries.md rule 15).
 *
 * `reservations.touristTaxModeSnapshot` (the mode the stay was collected under) and `touristTaxSoldAdults` / `touristTaxSoldOccupants`
 * (the party the solde was paid for) are stamped by the triggers of `schema.sql` the moment the stay is paid, frozen or declared. A
 * trigger watches the columns of the paid stay, not the platform's own flags nor the stay it never saw change, so a stay already paid
 * and still unstamped (a platform changed afterwards, a row written while the triggers were absent) is stamped here, with the same
 * SQL as the triggers, so that nothing declared today moves. A stamp already held is never rewritten.
 *
 * Runs at every boot, from `everyBootRepairs`, before the read views exist: it reads the tables (specs/tech/owner-read-views.md, rule 7).
 */

const modeOf = (alias) => `COALESCE(
      (SELECT CASE WHEN pl.collectsTouristTax = 0 THEN 'owner' WHEN pl.touristTaxRemittedByPlatform = 0 THEN 'platform_reversed' ELSE 'platform' END
         FROM platforms pl WHERE lower(pl.name) = lower(${alias}.platform) LIMIT 1),
      (SELECT CASE WHEN pl.collectsTouristTax = 0 THEN 'owner' WHEN pl.touristTaxRemittedByPlatform = 0 THEN 'platform_reversed' ELSE 'platform' END
         FROM ical_sources s JOIN platforms pl ON lower(pl.name) = lower(s.platformLabel)
        WHERE lower(s.platformKey) = lower(${alias}.platform) OR lower(s.platformLabel) = lower(${alias}.platform) LIMIT 1),
      'platform')`;

const collected = (alias) => `${alias}.kind = 'reservation' AND ${alias}.touristTaxModeSnapshot IS NULL
      AND lower(COALESCE(NULLIF(TRIM(${alias}.platform), ''), 'direct')) <> 'direct'
      AND (COALESCE(${alias}.balancePaid, 0) = 1 OR COALESCE(${alias}.complementPaid, 0) = 1 OR ${alias}.touristTaxFrozenAt IS NOT NULL OR ${alias}.touristTaxDeclaredAt IS NOT NULL)`;

const soldPartyDue = (alias) => `${alias}.kind = 'reservation' AND ${alias}.touristTaxSoldAdults IS NULL
      AND lower(COALESCE(NULLIF(TRIM(${alias}.platform), ''), 'direct')) <> 'direct' AND COALESCE(${alias}.balancePaid, 0) = 1`;
const soldAdults = (alias) => `COALESCE(${alias}.adults, 1)`;
const soldOccupants = (alias) => `COALESCE(${alias}.adults, 1) + COALESCE(${alias}.teens, 0) + COALESCE(${alias}.children, 0)`;

/**
 * Gives every platform stay already collected the mode of today and the party its solde was paid for. Idempotent.
 * @param {import('better-sqlite3').Database} db
 * @returns {{ backfilled: number, soldBackfilled: number }} the stays stamped
 */
function catchUpTouristTaxSnapshots(db) {
  const backfilled = db.prepare(`UPDATE reservations SET touristTaxModeSnapshot = ${modeOf('reservations')} WHERE ${collected('reservations')}`).run().changes;
  if (backfilled) console.log(`[migration:tourist-tax-mode-snapshot] ${backfilled} paid platform stay(s) keep the mode of today`);
  const soldBackfilled = db.prepare(`UPDATE reservations SET touristTaxSoldAdults = ${soldAdults('reservations')}, touristTaxSoldOccupants = ${soldOccupants('reservations')}
      WHERE ${soldPartyDue('reservations')}`).run().changes;
  if (soldBackfilled) console.log(`[migration:tourist-tax-sold-party] ${soldBackfilled} paid platform stay(s) keep the party they were paid for`);
  return { backfilled, soldBackfilled };
}

module.exports = { catchUpTouristTaxSnapshots };
