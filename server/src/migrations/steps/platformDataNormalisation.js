/**
 * SAS upsell options, platform names and slugs, extras on platform stays, offered resource totals, empty platforms, bed counts and the default options of each property.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runPlatformDataNormalisation(db) {
  // ---------- SAS ARRIVAL UPSELLS → CATALOGUE OPTION ----------
  // specs/sas/sas-upsells-activate-catalogue-option.md §5. The arrival SAS used to write « Ménage » and
  // « Linge de toilette » as CUSTOM lines, which the laundry + linen-stock aggregators (they join
  // `reservation_options → options WHERE countsAsBathroomLinen = 1`) never see. They now activate the
  // catalogue option instead, tagged `sasArrivalOrigin` so the SAS may remove what it added — and only
  // what it added (an option sold from the fiche is never touched).
  {
    const roCols = db.prepare('PRAGMA table_info(reservation_options)').all().map((c) => c.name);
    if (!roCols.includes('sasArrivalOrigin')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN sasArrivalOrigin INTEGER NOT NULL DEFAULT 0');
    }
    // How many people a per-person card option actually serves on each of its moments
    // (specs/options/card-option-served-persons.md §5). NULL = the whole party, which is what every line
    // written before this column means — hence no default and no backfill.
    if (!roCols.includes('cardPersons')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN cardPersons REAL');
    }
    // How many units of a SAS-origin row of an equipment article belong to the stay's SESSIONS (specs/linen/bathrobe-stay-option.md §10); the others are the stay's bathrobes.
    // NULL = every unit: that is what a SAS row of an equipment article meant before the arrival SAS could sell stay bathrobes of the same article, hence no default and no backfill.
    if (!roCols.includes('sasSessionUnits')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN sasSessionUnits INTEGER');
    }
    // Nights typed on a per-night option (specs/options/non-card-option-served-persons.md rule 19). NULL = the
    // stay, which is what every existing line means.
    if (!roCols.includes('cardNights')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN cardNights REAL');
    }
    // The property a line of a composed stay is sold on (specs/reservations/multi-property-stays.md rule 15). NULL = the fiche's own property,
    // which is what every line written before this column means — hence no default and no backfill.
    if (!roCols.includes('propertyId')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN propertyId INTEGER');
    }
    // A line of a composed stay sold for the whole stay (specs/reservations/composed-stay-shared-options.md rule 3). 0 = a property line, which is what every
    // line written before this column means.
    if (!roCols.includes('stayWide')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN stayWide INTEGER NOT NULL DEFAULT 0');
    }
    // 1 = the count of this line follows the party (specs/linen/bathrobe-stay-option.md rule 5); 0 = typed, which is what
    // every line written before this column means.
    if (!roCols.includes('countFollowsParty')) {
      db.exec('ALTER TABLE reservation_options ADD COLUMN countFollowsParty INTEGER NOT NULL DEFAULT 0');
    }
  }
  // One-shot data migration: a non-card line's base quantity becomes a stored typed count, at the SAME
  // amount (specs/options/non-card-option-served-persons.md rules 14-16). What cannot be migrated safely stays
  // as it is and is logged for a decision case by case.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'non_card_served_persons_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runServedPersonsOptionMigration } = require('../servedPersonsOptionMigration');
      db.transaction(() => {
        const { migrated, skipped } = runServedPersonsOptionMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        if (migrated.length > 0 || skipped.length > 0) {
          // eslint-disable-next-line no-console
          console.log(`[migration] ${migrationName}: ${migrated.length} migrated, ${skipped.length} left as they are`, JSON.stringify(skipped));
        }
      })();
    }
  }
  // One-shot data migration: move the existing SAS-origin custom lines onto their catalogue option, at
  // the SAME amount (a past stay is never re-quoted). A reservation already carrying the option is
  // skipped — deleting its custom line would silently lower what the guest owes — and logged for review.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'sas_upsell_custom_to_option_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runSasUpsellOptionMigration } = require('../sasUpsellOptionMigration');
      const tx = db.transaction(() => {
        const { migrated, skipped } = runSasUpsellOptionMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        if (migrated > 0 || skipped.length > 0) {
          // eslint-disable-next-line no-console
          console.log(`[migration:sas-upsell-custom-to-option] moved ${migrated} line(s) onto their catalogue option`
            + (skipped.length > 0 ? `; skipped (option already present, review by hand): ${skipped.join(', ')}` : ''));
        }
      });
      tx();
    }
  }

  // One-shot migration (specs/options/breakfast-option-planning-card.md §3 rule 7): the breakfast option gained
  // the per-day occurrence selection. Seed `cardOccurrences` on every existing reservation that carries
  // the breakfast option but has none yet — one entry per served morning (startDate, endDate] at the
  // reservation's breakfast hour — so its planning card keeps showing AND a future re-save preserves the
  // charge (a card-option with no occurrences would otherwise drop the line).
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'breakfast_card_occurrences_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    const roCols = db.prepare('PRAGMA table_info(reservation_options)').all().map((c) => c.name);
    const optCols = db.prepare('PRAGMA table_info(options)').all().map((c) => c.name);
    if (!ran && roCols.includes('cardOccurrences') && optCols.includes('autoOptionType')) {
      const rows = db.prepare(`
      SELECT ro.reservationId, ro.optionId, r.startDate, r.endDate,
             COALESCE(NULLIF(r.breakfastTime, ''), NULLIF(o.breakfastTime, ''), '09:00') AS bkfTime
        FROM reservation_options ro
        JOIN options o ON o.id = ro.optionId
        JOIN reservations r ON r.id = ro.reservationId
       WHERE o.autoOptionType = 'breakfast'
         AND (ro.cardOccurrences IS NULL OR TRIM(ro.cardOccurrences) = '')
    `).all();
      // Served mornings = (startDate, endDate] : exclude the arrival morning, include the departure one.
      const mornings = (start, end) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(start)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(end))) return [];
        let cur = Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10)) + 86400000;
        const cap = Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10));
        const out = [];
        for (let i = 0; i < 366 && cur <= cap; i += 1) { out.push(new Date(cur).toISOString().slice(0, 10)); cur += 86400000; }
        return out;
      };
      const upd = db.prepare('UPDATE reservation_options SET cardOccurrences = ? WHERE reservationId = ? AND optionId = ?');
      let migrated = 0;
      const tx = db.transaction(() => {
        for (const r of rows) {
          const occ = mornings(String(r.startDate), String(r.endDate)).map((d) => ({ date: d, time: r.bkfTime, done: false }));
          if (occ.length === 0) continue;
          upd.run(JSON.stringify(occ), r.reservationId, r.optionId);
          migrated += 1;
        }
      });
      tx();
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      if (migrated > 0) {
        // eslint-disable-next-line no-console
        console.log(`[migration:breakfast-card-occurrences] seeded occurrences on ${migrated} reservation(s)`);
      }
    }
  }

  // Backfill clientGrossAmount = finalPrice for direct bookings where the column is NULL. After
  // this spec the column is always populated (= the customer-paid TTC, regardless of platform).
  // For directs gross = net trivially; for platforms the value was already entered at booking time.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    db.prepare(`
    UPDATE reservations
       SET clientGrossAmount = finalPrice
     WHERE kind = 'reservation'
       AND clientGrossAmount IS NULL
       AND (platform IS NULL OR platform = 'direct')
  `).run();
  }

  // ---------- PLATFORM NAMES NORMALIZATION ----------
  // specs/platforms/normalize-platform-names.md §3.3. One-shot migration: every existing platform name
  // (across `platforms.name`, `ical_sources.platformLabel`, `reservations.platform`) is collapsed
  // to its canonical UpperCamelCase form. Conflicts in `platforms` (e.g. `Gitedefrance` and
  // `gitedefrance` both → `Gitedefrance`) are merged: the row with a non-NULL
  // `commissionAccountNumber` wins; tiebreak by lowest id. References in iCal sources +
  // reservations follow the merge. Idempotent via `migrations.platform_names_normalized_v1`.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'platform_names_normalized_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runPlatformNamesNormalization } = require('../normalizePlatformNamesMigration');
      const tx = db.transaction(() => {
        const { mergedCount, renamedCount } = runPlatformNamesNormalization(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:platform-names-normalized] merged ${mergedCount} conflict(s), renamed ${renamedCount} row(s)`);
      });
      tx();
    }
  }

  // Durable platform de-duplication by canonical name — runs on EVERY boot (idempotent), unlike the
  // one-shot above. Heals case-duplicate rows (e.g. « Lodgify » + « lodgify ») that the seeding can
  // re-introduce after the one-shot ran, which otherwise break the per-platform tourist-tax write/read
  // (the write hits one row, the read another). Merges operator-customised settings into the survivor.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    try {
      const { runPlatformSlugDedup } = require('../platformSlugDedupMigration');
      const tx = db.transaction(() => runPlatformSlugDedup(db));
      const { mergedCount, renamedCount, normalisedRefs } = tx();
      if (mergedCount || renamedCount || normalisedRefs) {
        // eslint-disable-next-line no-console
        console.log(`[platform-slug-dedup] merged ${mergedCount} duplicate(s), renamed ${renamedCount} row(s), normalised ${normalisedRefs} reference(s)`);
      }
    } catch (e) {
      console.error('[platform-slug-dedup] failed (non-fatal):', e && e.message);
    }
  }

  // specs/platforms/lodgify-decommission.md §3 rule 16 — one-shot: every existing source whose platform reads
  // « booking… » (`booking`, `booking-com`, `BookingTente`…) gets the « séjours en CLOSED » setting, which
  // used to be inferred from the exact slug `booking` only.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'ical_feed_marks_stays_closed_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { runClosedFeedMigration } = require('../../domains/calendar/models/icalClosedFeedMigration');
      const tx = db.transaction(() => {
        const ticked = runClosedFeedMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        return ticked;
      });
      // eslint-disable-next-line no-console
      console.log(`[migration:ical-feed-marks-stays-closed] ${tx()} source(s) ticked`);
    }
  }

  // ---------- FORCE EXTRAS TO COMPLÉMENT ON PLATFORM RESERVATIONS ----------
  // specs/sas/force-extras-complement-on-platform.md §3 rule 6. One-shot migration: every
  // extra line (`reservation_options`, `reservation_custom_options`, `reservation_resources`)
  // attached to a non-direct platform reservation is forced to `inComplement = 1` with
  // both contribs nulled. From this boot onwards, the reservationsModel enforces the same
  // invariant on every write — see `replaceOptions` / `replaceCustomOptions` /
  // `replaceResources`. Idempotent via `migrations.force_extras_complement_on_platform_v1`.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'force_extras_complement_on_platform_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runForceExtrasComplementOnPlatform } = require('../forceExtrasComplementOnPlatformMigration');
      const tx = db.transaction(() => {
        const { affectedReservations, affectedLines } = runForceExtrasComplementOnPlatform(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:force-extras-complement-on-platform] migrated ${affectedLines} extra line(s) across ${affectedReservations} reservation(s)`);
      });
      tx();
    }
  }

  // ---------- ZERO THE TOTAL OF OFFERED RESOURCE LINES ----------
  // specs/devis/devis-offered-resource-parity.md §3 rule 5. `insertResourceLine` used to re-bill an offered
  // resource at its catalogue price (`rr.totalPrice || unitPrice * qty` swallowed the engine's
  // legitimate 0), so every offered resource line was persisted WITH its price: the devis PDF printed it
  // unmarked and deducted it from the accommodation row. From this boot onwards the model stores 0; the
  // rows already written are repaired here. Idempotent via
  // `migrations.offered_resource_totals_zeroed_v1`.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'offered_resource_totals_zeroed_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runOfferedResourceTotalRepair } = require('../offeredResourceTotalRepair');
      const tx = db.transaction(() => {
        const { repairedCount } = runOfferedResourceTotalRepair(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:offered-resource-totals-zeroed] repaired ${repairedCount} offered resource line(s)`);
      });
      tx();
    }
  }

  // ---------- NORMALISE EMPTY PLATFORM TO 'direct' ----------
  // specs/linen/bed-config-in-linen-card.md §10 hotfix follow-up #4. Data invariant: the
  // `reservations.platform` column never holds NULL or empty/whitespace. Legacy rows that
  // pre-date the controller-level coercion get backfilled here. Idempotent via
  // `migrations.platform_empty_to_direct_v1`.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'platform_empty_to_direct_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runNormaliseEmptyPlatformMigration } = require('../normaliseEmptyPlatformMigration');
      const tx = db.transaction(() => {
        const { normalisedCount } = runNormaliseEmptyPlatformMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:platform-empty-to-direct] normalised ${normalisedCount} reservation(s)`);
      });
      tx();
    }
  }

  // ---------- ZERO BED COUNTS WHEN NO BED-LINEN OPTION ----------
  // specs/linen/bed-config-in-linen-card.md §5. One-shot migration: zero
  // `singleBeds / doubleBeds / babyBeds` for every reservation that has no
  // `countsAsBedLinen = 1` option in reservation_options AND whose property has no such
  // option in property_option_defaults. From this boot onwards, the reservationsController
  // enforces the same invariant on every save — see `create` / `update` and the
  // `hasBedLinenOption` helper. Idempotent via `migrations.zero_beds_when_no_bed_linen_option_v1`.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'zero_beds_when_no_bed_linen_option_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runZeroBedsWhenNoBedLinenMigration } = require('../zeroBedsWhenNoBedLinenMigration');
      const tx = db.transaction(() => {
        const { zeroedCount } = runZeroBedsWhenNoBedLinenMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:zero-beds-when-no-bed-linen-option] zeroed ${zeroedCount} reservation(s)`);
      });
      tx();
    }
  }

  // ---------- PROPERTY DEFAULT OPTIONS IMPLY APPLICABILITY ----------
  // specs/options/property-default-option-applicability.md rule 1. A property default
  // (`property_option_defaults`) means "auto-add this option on every reservation here" — which only
  // works if the option is also APPLICABLE to the property (`property_options`), because every code
  // path that lists a property's options (the reservation form's client filter, the pricing engine,
  // the public catalog) keys off `property_options`. Historically a default could be set without an
  // applicability row (e.g. the Gîte's bed-linen default pointing at an option scoped to another
  // property), so the option never rendered and its bed-config card never showed. Backfill the missing
  // links; `propertyOptionDefaultsModel.set()` keeps them in sync going forward. Idempotent via
  // INSERT OR IGNORE + the migrations flag.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'property_defaults_imply_applicability_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const tx = db.transaction(() => {
        const info = db.prepare(`
        INSERT OR IGNORE INTO property_options (propertyId, optionId)
        SELECT propertyId, optionId FROM property_option_defaults
      `).run();
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:property-defaults-imply-applicability] linked ${info.changes} option(s)`);
      });
      tx();
    }
  }

  // ---------- BACKFILL PROPERTY DEFAULT OPTIONS ONTO EXISTING RESERVATIONS ----------
  // specs/options/property-default-option-applicability.md §5. One-shot backfill: every property default
  // option (offered or chargeable, per the configured flag) is inserted onto existing
  // `kind='reservation'` rows of that property that lack it — mirroring the iCal-import default insert
  // (0-priced; the engine recomputes on the next save, and `getApplicableOptions` now keeps a
  // property-default option so it persists). This materialises e.g. the Gîte's offered bed-linen
  // default on existing reservations so the in-card bed-config editor finally shows. Idempotent via
  // `migrations.backfill_property_default_options_v1` + the migration's own NOT EXISTS guard.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'backfill_property_default_options_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const { runBackfillPropertyDefaultOptionsMigration } = require('../backfillPropertyDefaultOptionsMigration');
      const tx = db.transaction(() => {
        const { insertedCount } = runBackfillPropertyDefaultOptionsMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:backfill-property-default-options] inserted ${insertedCount} reservation option(s)`);
      });
      tx();
    }
  }
}

module.exports = { run: runPlatformDataNormalisation };
