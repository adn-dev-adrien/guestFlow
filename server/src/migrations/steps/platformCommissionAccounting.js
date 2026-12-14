/**
 * Platform commission accounting columns and tables, cancellation compensations, and the `migrations` ledger table itself.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */
const { appSettingsColumnAdder } = require('./appSettingsColumns');

function runPlatformCommissionAccounting(db) {
  const tryAddAppSettingsCol = appSettingsColumnAdder(db);

  // ---------- PLATFORM COMMISSION ACCOUNTING ----------
  // specs/accounting/accounting-platform-commission-and-no-deposit.md §3.1.
  // Single source of truth for the per-platform commission config (deduped across all iCal sources).
  // `direct` is auto-seeded (never used at export time, kept visible in the UI for consistency).
  // New platforms appear automatically on the dedicated page after their first iCal source is created
  // (the propertyIcalModel calls platformsModel.upsertByName on every successful create/update).
  db.exec(`
  CREATE TABLE IF NOT EXISTS platforms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    commissionAccountNumber TEXT,
    hasVatOnCommission INTEGER NOT NULL DEFAULT 0
  )
`);
  // Drop the legacy `commissionRatePercent` column (only ever held informational values for a
  // UI cross-check that turned out to be useless — see spec §3.1 and the §6 page layout
  // after the 2026-06-04 cleanup). Idempotent: SKIP when column absent. Safe to run on every
  // boot since the column is no longer referenced anywhere.
  {
    const platformCols = db.prepare("PRAGMA table_info(platforms)").all().map((c) => c.name);
    if (platformCols.includes('commissionRatePercent')) {
      db.exec('ALTER TABLE platforms DROP COLUMN commissionRatePercent');
    }
    // Commission % per platform (specs/platforms/platform-price-from-commission.md): now functional — drives the
    // « prix plateforme » gross-up on the property tarif page (gross = net / (1 − c/100)). Global per
    // platform. Distinct from the dropped informational `commissionRatePercent`.
    if (!platformCols.includes('commissionPercent')) {
      db.exec('ALTER TABLE platforms ADD COLUMN commissionPercent REAL NOT NULL DEFAULT 0');
    }
    // specs/platforms/platforms-and-ical-rework.md §3 rule 6 — the GLOBAL per-platform calendar colour. NULL ⇒
    // fall back to the built-in `KNOWN_PLATFORM_COLORS` default. Authoritative source for the calendar
    // colour endpoint (replaces the per-source `ical_sources.platformColor`, kept for back-compat).
    if (!platformCols.includes('color')) {
      db.exec('ALTER TABLE platforms ADD COLUMN color TEXT');
    }
    // specs/tourist-tax/per-platform-tourist-tax-three-way.md — the tourist-tax handling is now GLOBAL per platform
    // (was per-property on `ical_sources`): changing it for a platform applies to every property.
    //   collectsTouristTax           = 1 → the platform charges the guest (tax not billed by us);
    //                                  0 → we charge it at arrival (complément).
    //   touristTaxRemittedByPlatform = 1 → the platform remits it to the commune (we never touch it);
    //                                  0 → WE remit it → the stay shows in the « Taxe de séjour » page.
    // Three valid states: platform (1,1), platform_reversed (1,0), owner (0,0).
    if (!platformCols.includes('collectsTouristTax')) {
      db.exec('ALTER TABLE platforms ADD COLUMN collectsTouristTax INTEGER NOT NULL DEFAULT 1');
    }
    if (!platformCols.includes('touristTaxRemittedByPlatform')) {
      db.exec('ALTER TABLE platforms ADD COLUMN touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1');
      // One-time backfill from the per-property ical_sources flags (the previous source of truth). For
      // each platform, adopt the first non-default per-source mode so an operator who already flipped a
      // source keeps that intent globally. Matched by slug-insensitive name = platformLabel. Idempotent
      // (guarded on the column being freshly added).
      try {
        db.exec(`
        UPDATE platforms SET
          collectsTouristTax = COALESCE((
            SELECT s.collectsTouristTax FROM ical_sources s
            WHERE lower(s.platformLabel) = lower(platforms.name) ORDER BY s.collectsTouristTax ASC LIMIT 1
          ), collectsTouristTax),
          touristTaxRemittedByPlatform = COALESCE((
            SELECT s.touristTaxRemittedByPlatform FROM ical_sources s
            WHERE lower(s.platformLabel) = lower(platforms.name) ORDER BY s.touristTaxRemittedByPlatform ASC LIMIT 1
          ), touristTaxRemittedByPlatform)
      `);
        // Enforce the invariant: collecting-at-arrival always means we remit.
        db.exec('UPDATE platforms SET touristTaxRemittedByPlatform = 0 WHERE collectsTouristTax = 0');
      } catch (e) {
        console.error('[tourist-tax] platforms backfill from ical_sources failed (non-fatal):', e && e.message);
      }
    }
    // specs/platforms/platform-deposit-toggle.md — per-platform "takes an acompte?" flag (GLOBAL per platform, like
    // the tourist-tax mode). 0 (default) = no acompte → the engine forces deposit=0 and puts everything in
    // the solde (the legacy behaviour for every platform). 1 = the platform's reservations use the normal
    // acompte/solde split. Idempotent ADD COLUMN; DEFAULT 0 → no behaviour change for existing platforms.
    if (!platformCols.includes('platformTakesDeposit')) {
      db.exec('ALTER TABLE platforms ADD COLUMN platformTakesDeposit INTEGER NOT NULL DEFAULT 0');
    }
    // specs/platforms/platform-payout-due-date.md §3.1 rule 6 — how many days after the guest leaves the platform
    // is expected to settle. Drives `balanceDueDate = endDate + payoutDueDays` on every non-direct
    // reservation, and therefore the dashboard's « Virement plateforme en retard » alert. GLOBAL per
    // platform (Airbnb pays within days, Booking invoices at the month's end). DEFAULT 10 is the
    // intended value for every existing row — no backfill, and no reservation row is rewritten.
    if (!platformCols.includes('payoutDueDays')) {
      db.exec('ALTER TABLE platforms ADD COLUMN payoutDueDays INTEGER NOT NULL DEFAULT 10');
    }
    // specs/platforms/platform-host-statement-and-commission-vat.md rule 13 — the VAT regime of the platform's commission
    // (`fr_vat` | `eu_reverse_charge` | `no_vat`). It replaces the « TVA déductible » box: a box ticked becomes
    // `fr_vat`, any other platform `no_vat`, so every export stays byte-identical until the operator sets the regimes.
    if (!platformCols.includes('commissionVatRegime')) {
      db.exec("ALTER TABLE platforms ADD COLUMN commissionVatRegime TEXT NOT NULL DEFAULT 'no_vat'");
      db.exec("UPDATE platforms SET commissionVatRegime = CASE WHEN hasVatOnCommission = 1 THEN 'fr_vat' ELSE 'no_vat' END");
    }
  }
  // specs/platforms/platforms-and-ical-rework.md §3 rule 10 — per (property, platform) "hidden from this
  // property's reservation views" flag. Independent of `isActive` (sync inclusion); a disabled
  // platform's bookings still block dates (availability is unchanged) but are hidden from the
  // property calendar/list. Idempotent ADD COLUMN for DBs predating the baseline.
  {
    const icalSourceCols = db.prepare('PRAGMA table_info(ical_sources)').all().map((c) => c.name);
    if (!icalSourceCols.includes('disabled')) {
      db.exec('ALTER TABLE ical_sources ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
    }
    // specs/platforms/platforms-and-ical-rework.md §6 — structured per-category sync counts (JSON) so the "État"
    // cell can render one icon + number per category (created/updated/removed/unchanged/locked/skipped)
    // instead of a free-text message. Written on every successful sync; the message is kept as fallback.
    if (!icalSourceCols.includes('lastSyncCounts')) {
      db.exec('ALTER TABLE ical_sources ADD COLUMN lastSyncCounts TEXT');
    }
    // specs/tourist-tax/per-platform-tourist-tax-three-way.md §5 — split the binary `collectsTouristTax` into a
    // three-way handling by adding a "who remits the tax to the commune" flag:
    //   touristTaxRemittedByPlatform = 1 → the platform remits it itself (we never touch it; default,
    //     = legacy `collectsTouristTax = 1` "platform" case).
    //   touristTaxRemittedByPlatform = 0 → WE remit it (the platform reverses it to us, OR we collect
    //     it at arrival) → the reservation shows in Suivi taxe de séjour + the 46710000 accounting line.
    // The DEFAULT 1 + the backfill below make every existing source resolve to its current behaviour
    // (owner-collect rows say "we remit", platform-collect rows stay hidden) until the operator picks
    // the new "reversée à vous" mode.
    if (!icalSourceCols.includes('touristTaxRemittedByPlatform')) {
      db.exec('ALTER TABLE ical_sources ADD COLUMN touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1');
      db.exec('UPDATE ical_sources SET touristTaxRemittedByPlatform = 0 WHERE collectsTouristTax = 0');
    }
    // specs/platforms/ical-sync-mapping-resilience.md §5 — consecutive-empty-fetch counter backing the
    // empty-feed guard: a feed that suddenly parses to 0 events while mappings exist is only
    // trusted (→ soft-cancellation sweep) from the 2nd consecutive empty fetch.
    if (!icalSourceCols.includes('emptyFeedStreak')) {
      db.exec('ALTER TABLE ical_sources ADD COLUMN emptyFeedStreak INTEGER NOT NULL DEFAULT 0');
    }
    // specs/platforms/lodgify-decommission.md §3 rule 16 — the feed marks every stay « CLOSED - Not available »
    // (Booking.com). 1/0 = the operator's choice on the platforms tab; NULL = not chosen yet, the platform's
    // spelling decides (`utils/icalClosedFeed.js`). The one-shot migration below ticks existing Booking rows.
    if (!icalSourceCols.includes('feedMarksStaysClosed')) {
      db.exec('ALTER TABLE ical_sources ADD COLUMN feedMarksStaysClosed INTEGER');
    }
  }
  // Always-present 'direct' row + auto-seed from EVERY known platform string in the DB
  // (idempotent via INSERT OR IGNORE):
  //   1. `ical_sources.platformLabel` — every iCal source declared by the operator.
  //   2. `reservations.platform` — covers manually-entered platform reservations whose source
  //      isn't an iCal sync (e.g. operator typed "Booking" while creating a one-off reservation).
  // The operator can refresh the list at runtime from `/comptabilite/plateformes` (POST
  // `/api/accounting/platform-accounts/refresh`) — see platformsModel.rescan.
  db.prepare("INSERT OR IGNORE INTO platforms (name) VALUES ('direct')").run();
  db.exec(`
  INSERT OR IGNORE INTO platforms (name)
  SELECT DISTINCT platformLabel FROM ical_sources
   WHERE platformLabel IS NOT NULL AND platformLabel != ''
`);
  db.exec(`
  INSERT OR IGNORE INTO platforms (name)
  SELECT DISTINCT platform FROM reservations
   WHERE platform IS NOT NULL AND platform != '' AND LOWER(platform) != 'direct'
`);

  // specs/platforms/platforms-and-ical-rework.md §5 — one-time backfill of the GLOBAL `platforms.color` from the operator's
  // per-source colours; the old built-in palette is not a custom colour (specs/planning/calendar-property-parity.md rule 6).
  require('../platformColorBackfill').backfillPlatformColors(db);

  // specs/platforms/platforms-and-ical-rework.md — fold the legacy singular "Gîte de France" (slug `gitedefrance`)
  // into the canonical plural "Gîtes de France" ("GitesDeFrance"). Same brand, must show as one. Slug-based
  // + idempotent (no-op once merged); safe (relabels, drops only empty-URL placeholder duplicates).
  try {
    const { mergePlatformDuplicates } = require('../../domains/calendar/models/platformMerge');
    mergePlatformDuplicates(db, { slugs: ['gitedefrance', 'gitesdefrance'], targetName: 'GitesDeFrance' });
  } catch (e) {
    console.error('[platform-merge] Gîtes-de-France fold failed (non-fatal):', e && e.message);
  }

  // Global commission settings (default account + commission VAT rate). The VAT rate lives in
  // Settings → Général → Taux de TVA alongside the existing vatRate (per spec §3.7 rule 17b).
  tryAddAppSettingsCol('defaultCommissionAccountNumber', "ALTER TABLE app_settings ADD COLUMN defaultCommissionAccountNumber TEXT NOT NULL DEFAULT '622600'");
  tryAddAppSettingsCol('vatRateCommission',              "ALTER TABLE app_settings ADD COLUMN vatRateCommission REAL NOT NULL DEFAULT 20");

  // Cancellation compensation — the money a platform pays back when a guest cancels outside the
  // free-cancellation window (specs/payments/cancellation-compensation.md §5). Credited to a « produits divers »
  // account with no VAT by default: a sum kept after a désistement is an indemnity, outside the scope
  // of VAT (CJUE Société thermale d'Eugénie-les-Bains, C-277/05). Both are settings so the accountant
  // can overrule the default without a code change — the journal entry is built at read time.
  tryAddAppSettingsCol('cancellationCompensationAccount', "ALTER TABLE app_settings ADD COLUMN cancellationCompensationAccount TEXT NOT NULL DEFAULT '75880000'");
  tryAddAppSettingsCol('vatRateCancellationCompensation', "ALTER TABLE app_settings ADD COLUMN vatRateCancellationCompensation REAL NOT NULL DEFAULT 0");

  // specs/payments/cancellation-compensation.md §5 — one row per compensation a platform owes (or has paid) us
  // for a cancelled stay. Standalone by design: approving an iCal cancellation DELETES the reservation,
  // so the row carries a frozen snapshot (property name, platform, client name, stay dates, lost stay
  // amount) instead of foreign keys — `reservationId` / `propertyId` are informational and deliberately
  // NOT declared as FKs, since the reservation is gone by the time the row is committed.
  // `status` walks 'pending' (editable, invisible to accounting) → 'received' (frozen, booked at
  // `receivedDate`). Additive table, starts empty, no backfill.
  db.exec(`
  CREATE TABLE IF NOT EXISTS cancellation_compensations (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    cancellationAlertId INTEGER UNIQUE,
    reservationId       INTEGER,
    propertyId          INTEGER,
    propertyName        TEXT    NOT NULL DEFAULT '',
    platform            TEXT    NOT NULL DEFAULT '',
    clientFirstName     TEXT    NOT NULL DEFAULT '',
    clientLastName      TEXT    NOT NULL DEFAULT '',
    startDate           TEXT,
    endDate             TEXT,
    cancelledStayAmount REAL,
    expectedAmount      REAL    NOT NULL DEFAULT 0,
    expectedDate        TEXT,
    receivedAmount      REAL,
    receivedDate        TEXT,
    status              TEXT    NOT NULL DEFAULT 'pending',
    notes               TEXT    NOT NULL DEFAULT '',
    createdAt           TEXT    NOT NULL DEFAULT (datetime('now')),
    updatedAt           TEXT    NOT NULL DEFAULT (datetime('now'))
  )
`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_cancellation_comp_status ON cancellation_compensations (status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_cancellation_comp_received ON cancellation_compensations (receivedDate)');

  // Idempotency table for one-shot data migrations (= "schema_versions" by another name, kept
  // simple). Each one-shot migration inserts its name when it runs successfully.
  db.exec(`
  CREATE TABLE IF NOT EXISTS migrations (
    name TEXT PRIMARY KEY,
    ran_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

  // One-shot migration: collapse legacy platform deposits into balance. Per spec §3.3 + §3.4,
  // every platform reservation is paid in a single bank transfer, so depositAmount must be 0.
  // Past CSV exports change retroactively on these rows — accepted call per spec rule 9.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'platform_no_deposit_v1';
    const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
    if (!ran) {
      const candidates = db.prepare(`
      SELECT id FROM reservations
       WHERE kind = 'reservation'
         AND platform IS NOT NULL
         AND platform != 'direct'
         AND depositAmount > 0
    `).all();
      if (candidates.length > 0) {
        const tx = db.transaction(() => {
          db.prepare(`
          UPDATE reservations
             SET balanceAmount = balanceAmount + depositAmount,
                 depositAmount = 0,
                 depositPaid = 0,
                 depositPaidDate = NULL,
                 depositDueDate = NULL
           WHERE kind = 'reservation'
             AND platform IS NOT NULL
             AND platform != 'direct'
             AND depositAmount > 0
        `).run();
          // Null out per-line acompte contribs on the migrated reservations' children — the
          // contrib-driven path falls back to legacy pro-rata for any reservation already paid.
          const ids = candidates.map((c) => c.id);
          const placeholders = ids.map(() => '?').join(',');
          if (ids.length > 0) {
            db.prepare(`UPDATE reservation_options SET acompteContribTtc = NULL WHERE reservationId IN (${placeholders})`).run(...ids);
            db.prepare(`UPDATE reservation_custom_options SET acompteContribTtc = NULL WHERE reservationId IN (${placeholders})`).run(...ids);
            db.prepare(`UPDATE reservation_resources SET acompteContribTtc = NULL WHERE reservationId IN (${placeholders})`).run(...ids);
            db.prepare(`UPDATE reservations SET accommodationAcompteContribTtc = NULL, touristTaxAcompteContribTtc = NULL WHERE id IN (${placeholders})`).run(...ids);
          }
        });
        tx();
      }
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      if (candidates.length > 0) {
        // eslint-disable-next-line no-console
        console.log(`[migration:platform-no-deposit] migrated ${candidates.length} reservation(s)`);
      }
    }
  }
}

module.exports = { run: runPlatformCommissionAccounting };
