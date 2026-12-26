/**
 * specs/options/baby-bed-supplement.md rule 20 (amended 2026-12-26, genericity-7) — « Lit bébé gratuit » becomes a platform setting
 * (`platforms.babyBedFree`) instead of a platform name written in the price rule. The column is added once, and the platforms that were
 * free before (the Booking.com channel, spelled any way) are ticked in the same step, so no stay changes price. Idempotent: the tick is
 * only ever made when the column is added, never over a choice the operator made later. `schema.sql` already holds the end state, so a
 * fresh database runs it as a no-op.
 */

const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);

/** The tick itself, reusable on rows loaded after the boot (the price gate replays it on the production copy). → platforms ticked. */
function tickFormerFreePlatforms(db) {
  const rows = db.prepare('SELECT id, name FROM platforms').all()
    .filter((r) => String(r.name || '').toLowerCase().replace(/[^a-z0-9]/g, '').startsWith('booking'));
  const tick = db.prepare('UPDATE platforms SET babyBedFree = 1 WHERE id = ?');
  rows.forEach((r) => tick.run(r.id));
  return rows.length;
}

function run(db) {
  let ticked = 0;
  if (!hasColumn(db, 'platforms', 'babyBedFree')) {
    db.exec('ALTER TABLE platforms ADD COLUMN babyBedFree INTEGER NOT NULL DEFAULT 0');
    ticked = tickFormerFreePlatforms(db);
  }
  // The seeds cached the set before this column existed on an installed database: read it again.
  require('../domains/catalogue/utils/platformNameFormat').refreshBabyBedFreeChannels(db);
  return ticked;
}

module.exports = { run, tickFormerFreePlatforms };
