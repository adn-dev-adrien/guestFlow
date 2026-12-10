/**
 * The tourist-tax mode a platform stay was collected under (specs/tourist-tax/per-platform-tourist-tax-three-way.md rule 6, D-L2-9).
 *
 * `reservations.touristTaxModeSnapshot` ('owner' | 'platform' | 'platform_reversed') is stamped by a trigger the moment the stay's solde or
 * complement is marked paid, or its tax is frozen or declared, on every path that writes those columns. The same file stamps the party the solde was paid for
 * (`touristTaxSoldAdults`, `touristTaxSoldOccupants`). Readers resolve it before the platform's live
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

const soldPartyDue = (alias) => `${alias}.kind = 'reservation' AND ${alias}.touristTaxSoldAdults IS NULL
      AND lower(COALESCE(NULLIF(TRIM(${alias}.platform), ''), 'direct')) <> 'direct' AND COALESCE(${alias}.balancePaid, 0) = 1`;
const soldAdults = (alias) => `COALESCE(${alias}.adults, 1)`;
const soldOccupants = (alias) => `COALESCE(${alias}.adults, 1) + COALESCE(${alias}.teens, 0) + COALESCE(${alias}.children, 0)`;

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
  // Round 4 tourist-tax-e7 — the snapshot belongs to the collected money: once nothing is collected, frozen or declared any more (the mark that stamped it
  // undone), an unpaid stay follows its platform's current mode again, and the party the solde was paid for goes with its mark.
  db.exec(`CREATE TRIGGER IF NOT EXISTS reservations_tax_mode_snapshot_clear
      AFTER UPDATE OF balancePaid, complementPaid, touristTaxFrozenAt, touristTaxDeclaredAt ON reservations
      WHEN NEW.touristTaxModeSnapshot IS NOT NULL AND COALESCE(NEW.balancePaid, 0) = 0 AND COALESCE(NEW.complementPaid, 0) = 0
        AND NEW.touristTaxFrozenAt IS NULL AND NEW.touristTaxDeclaredAt IS NULL
      BEGIN UPDATE reservations SET touristTaxModeSnapshot = NULL WHERE id = NEW.id; END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS reservations_tax_sold_party_clear
      AFTER UPDATE OF balancePaid ON reservations
      WHEN NEW.touristTaxSoldAdults IS NOT NULL AND COALESCE(NEW.balancePaid, 0) = 0
      BEGIN UPDATE reservations SET touristTaxSoldAdults = NULL, touristTaxSoldOccupants = NULL WHERE id = NEW.id; END;`);
  // The party the solde was paid for (platform-added-guests-tourist-tax rule 3): stays already paid hold the party of today, so nothing declared moves.
  const soldBackfilled = db.prepare(`UPDATE reservations SET touristTaxSoldAdults = ${soldAdults('reservations')}, touristTaxSoldOccupants = ${soldOccupants('reservations')}
      WHERE ${soldPartyDue('reservations')}`).run().changes;
  if (soldBackfilled) console.log(`[migration:tourist-tax-sold-party] ${soldBackfilled} paid platform stay(s) keep the party they were paid for`);
  for (const event of ['INSERT', 'UPDATE OF balancePaid']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS reservations_tax_sold_party_${event.startsWith('INSERT') ? 'insert' : 'update'}
        AFTER ${event} ON reservations
        WHEN ${soldPartyDue('NEW')}
        BEGIN UPDATE reservations SET touristTaxSoldAdults = ${soldAdults('NEW')}, touristTaxSoldOccupants = ${soldOccupants('NEW')} WHERE id = NEW.id; END;`);
  }
  return backfilled;
}

module.exports = { runModeSnapshotMigration };
