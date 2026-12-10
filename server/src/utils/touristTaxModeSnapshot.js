/**
 * The tourist-tax mode a platform stay was collected under (specs/tourist-tax/per-platform-tourist-tax-three-way.md rule 6, D-L2-9).
 *
 * `reservations.touristTaxModeSnapshot` ('owner' | 'platform' | 'platform_reversed') is stamped by a trigger the moment the stay's solde or
 * complement is marked paid, or its tax is frozen or declared, on every path that writes those columns. Readers resolve it before the platform's live
 * mode (utils/platformTaxMode `modeRowOfSnapshot`, utils/touristTaxFreeze `taxOnArrivalSql` / `weRemitSql`). A direct stay holds none: its tax is always ours.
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

/** Gives every platform stay already collected the mode of today (so nothing declared today moves) and installs the stamping triggers. Idempotent. */
function runModeSnapshotMigration(db) {
  const backfilled = db.prepare(`UPDATE reservations SET touristTaxModeSnapshot = ${modeOf('reservations')} WHERE ${collected('reservations')}`).run().changes;
  if (backfilled) console.log(`[migration:tourist-tax-mode-snapshot] ${backfilled} paid platform stay(s) keep the mode of today`);
  for (const event of ['INSERT', 'UPDATE OF balancePaid, complementPaid, touristTaxFrozenAt, touristTaxDeclaredAt']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS reservations_tax_mode_snapshot_${event.startsWith('INSERT') ? 'insert' : 'update'}
        AFTER ${event} ON reservations
        WHEN ${collected('NEW')}
        BEGIN UPDATE reservations SET touristTaxModeSnapshot = ${modeOf('NEW')} WHERE id = NEW.id; END;`);
  }
  return backfilled;
}

module.exports = { runModeSnapshotMigration };
