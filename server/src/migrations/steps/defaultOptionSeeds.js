/**
 * The seeded catalogue options (linen, breakfast, cleaning, insurance, baby bed), option categories and the stay-wide options.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runDefaultOptionSeeds(db) {
  const { ensureDefaultBedLinenOption } = require('../../domains/catalogue/models/bedLinenSeed');
  ensureDefaultBedLinenOption(db);
  db.ensureDefaultBedLinenOption = ensureDefaultBedLinenOption;

  const { ensureDefaultBathroomLinenOption } = require('../../domains/catalogue/models/bathroomLinenSeed');
  ensureDefaultBathroomLinenOption(db);
  db.ensureDefaultBathroomLinenOption = ensureDefaultBathroomLinenOption;

  const { ensureDefaultBathMatOption } = require('../../domains/catalogue/models/bathMatSeed');
  ensureDefaultBathMatOption(db);
  db.ensureDefaultBathMatOption = ensureDefaultBathMatOption;

  // specs/options/breakfast-option-and-planning-card.md §3 rule 1. Same idempotent typed-default
  // pattern as the two linen seeds above: ensures the catalog carries exactly one
  // `autoOptionType = 'breakfast'` row, promoting any existing operator-created variant
  // before inserting a fresh row.
  const { ensureDefaultBreakfastOption } = require('../../domains/catalogue/models/breakfastSeed');
  ensureDefaultBreakfastOption(db);
  db.ensureDefaultBreakfastOption = ensureDefaultBreakfastOption;

  // specs/emails/j1-arrival-reminder-email.md §4.1 — tag the existing "Ménage" option with
  // `autoOptionType = 'cleaning'` so the J-1 reminder can detect whether cleaning was booked.
  // Promotion only (never creates a row); idempotent; untyped rows only.
  const { ensureCleaningOptionTagged } = require('../../domains/catalogue/models/cleaningOptionSeed');
  ensureCleaningOptionTagged(db);
  db.ensureCleaningOptionTagged = ensureCleaningOptionTagged;

  // specs/payments/cancellation-insurance.md §3.2 — the « Assurance annulation » article, seeded « par nuit »
  // and unpriced (0 €) so it stays invisible to guests until Adrien sets its tariff. Keyed by
  // `seedKey`, linked to every property on each boot.
  const { ensureCancellationInsuranceOption } = require('../../domains/catalogue/models/cancellationInsuranceSeed');
  ensureCancellationInsuranceOption(db);
  db.ensureCancellationInsuranceOption = ensureCancellationInsuranceOption;

  // specs/options/baby-bed-supplement.md §5 — the « Lit bébé » supplement (5 € per cot, for the stay). Same
  // structural contract: keyed by `seedKey`, linked to every property on each boot. Engine-managed
  // (`autoOptionType = 'baby_bed'`), so it is derived from the reservation's cot count, never ticked.
  const { ensureBabyBedSupplementOption } = require('../../domains/catalogue/models/babyBedSupplementSeed');
  ensureBabyBedSupplementOption(db);
  db.ensureBabyBedSupplementOption = ensureBabyBedSupplementOption;

  // One-shot migration (specs/options/option-categories.md §5.3): file the options that pre-date the category
  // column into their group. The 5 « Animation… » rows and « Le repas des trappeurs » were created by
  // hand, so they carry no seedKey and no seed ever touched them — this backfill
  // is the only thing that categorises them. Untouched afterwards: the operator owns the label.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'option_categories_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    const optCols = db.prepare('PRAGMA table_info(options)').all().map((c) => c.name);
    if (!ran && optCols.includes('category')) {
      const { runOptionCategoriesMigration } = require('../../domains/catalogue/models/optionCategoriesMigration');
      const { animations, meals } = runOptionCategoriesMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      if (animations > 0 || meals > 0) {
        // eslint-disable-next-line no-console
        console.log(`[migration:option-categories] categorised ${animations} animation(s) + ${meals} meal(s)`);
      }
    }
  }

  // One-shot follow-up (specs/options/option-categories.md §5.3bis): the breakfast option joins
  // « Restauration » but stays pinned outside the collapse. Separate flag from
  // `option_categories_v1` because that one has already run on the dev database.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'option_breakfast_restauration_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    const optCols = db.prepare('PRAGMA table_info(options)').all().map((c) => c.name);
    if (!ran && optCols.includes('alwaysVisible')) {
      const { runBreakfastCategoryMigration } = require('../../domains/catalogue/models/optionCategoriesMigration');
      const { moved } = runBreakfastCategoryMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      if (moved > 0) {
        // eslint-disable-next-line no-console
        console.log(`[migration:breakfast-restauration] moved ${moved} breakfast option(s) into Restauration (pinned)`);
      }
    }
  }

  // One-shot seed (specs/reservations/composed-stay-shared-options.md rule 2): the articles bought for the party, not for a house, are ticked « Commune à tout le séjour ».
  // Recorded, never re-run: an option the operator unticks stays unticked.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'option_stay_wide_v1';
    const optCols = db.prepare('PRAGMA table_info(options)').all().map((c) => c.name);
    if (optCols.includes('stayWide') && !db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { seedStayWideOptions } = require('../../domains/reservations/utils/stayWideOptions');
      const ticked = db.transaction(() => {
        const count = seedStayWideOptions(db);
        db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
        return count;
      })();
      if (ticked > 0) console.log(`[migration:${migrationName}] ${ticked} option(s) ticked « Commune à tout le séjour »`);
    }
  }
}

module.exports = { run: runDefaultOptionSeeds };
