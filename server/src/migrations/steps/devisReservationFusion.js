/**
 * Devis folded into reservations (after an automatic backup), the iCal export tokens and the default bed-linen option.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runDevisReservationFusion(db) {
  // ---------- DEVIS ↔ RESERVATION FUSION ----------
  // Devis are unified into `reservations` (kind='devis'); their lines live in the reservation_* children.
  // Fresh installs never create devis_* tables. Existing installs are migrated ONCE (after an automatic
  // backup) and the legacy devis_* tables are dropped. See specs/devis/devis-reservation-fusion.md.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const rcols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
    if (!rcols.includes('kind')) db.exec("ALTER TABLE reservations ADD COLUMN kind TEXT NOT NULL DEFAULT 'reservation'");
    if (!rcols.includes('devisNumber')) db.exec('ALTER TABLE reservations ADD COLUMN devisNumber TEXT');
    if (!rcols.includes('devisStatus')) db.exec('ALTER TABLE reservations ADD COLUMN devisStatus TEXT');
    if (!rcols.includes('validUntil')) db.exec('ALTER TABLE reservations ADD COLUMN validUntil TEXT');
    if (!rcols.includes('convertedReservationId')) db.exec('ALTER TABLE reservations ADD COLUMN convertedReservationId INTEGER');
    // 2026-06-06 — bilingual devis PDF (specs/devis/devis-english-language.md). 'fr' (default) | 'en'.
    // Existing devis backfill to 'fr' via the DEFAULT clause; the PDF endpoint reads this column.
    if (!rcols.includes('pdfLanguage')) db.exec("ALTER TABLE reservations ADD COLUMN pdfLanguage TEXT NOT NULL DEFAULT 'fr'");
    // Human-readable reservation number (specs/reservations/reservation-number-and-search.md). NULL for devis
    // (they keep devisNumber); partial unique index mirrors ux_reservations_devisNumber.
    if (!rcols.includes('reservationNumber')) db.exec('ALTER TABLE reservations ADD COLUMN reservationNumber TEXT');
    // Per-reservation email language (specs/emails/email-language-fr-en.md). 'fr' (default) | 'en'. Existing rows
    // backfill to 'fr' via the DEFAULT clause; the email preview/send pipeline reads this column.
    if (!rcols.includes('emailLanguage')) db.exec("ALTER TABLE reservations ADD COLUMN emailLanguage TEXT NOT NULL DEFAULT 'fr'");
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_reservations_devisNumber ON reservations(devisNumber) WHERE devisNumber IS NOT NULL');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ux_reservations_reservationNumber ON reservations(reservationNumber) WHERE reservationNumber IS NOT NULL');
    db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_kind ON reservations(kind)');

    const { migrateDevisIntoReservations, assessDevisFusion, dropLegacyDevisTables } = require('../devisFusionMigration');
    // Robust boot decision (works on prod, not just the dev symptom — see assessDevisFusion). A
    // pre-migration `.bak` is written ONLY for the genuine one-time fusion, never on every boot.
    const fusion = assessDevisFusion(db);
    if (fusion.action === 'migrate') {
      try {
        const backupPath = `${db.dbPath}.pre-devis-fusion-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
        db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
        console.log('[Fusion] Pre-migration backup written to', backupPath);
        const result = migrateDevisIntoReservations(db);
        console.log('[Fusion] devis → reservations:', JSON.stringify(result));
      } catch (err) {
        console.error('[Fusion] Devis fusion failed — DB left unchanged (restore the .bak if needed):', err.message);
        throw err;
      }
    } else if (fusion.action === 'dropLeftover') {
      // Rows already fused, the legacy devis_* tables are EMPTY husks (a pre-atomic-migration artefact).
      // Drop them once — no data to lose, no backup. This ends the boot loop that used to re-write a
      // `.pre-devis-fusion-*.bak` on every start.
      dropLegacyDevisTables(db);
      console.log('[Fusion] Dropped empty legacy devis_* tables (rows already fused) — no backup needed.');
    } else if (fusion.action === 'skipAmbiguous') {
      // Legacy devis rows AND fused rows coexist — the atomic migration can't produce this, so it's a
      // corrupt/partial artefact. Never auto-resolve (data-loss risk) and never re-backup; surface it.
      console.warn(`[Fusion] Ambiguous devis state — left untouched for manual check (legacy devis rows: ${fusion.pendingDevis}, fused: ${fusion.alreadyFused}, legacy rows total: ${fusion.legacyRowTotal}).`);
    }
  }

  // Hourly-scheduled resources (specs/resources/resource-hourly-scheduling.md): a time-banded grid (day/evening
  // rate + an evening switch time), a separate « extérieurs » rate pair, and a planning-card flag. Plus a
  // per-reservation session list. Idempotent ALTERs for DBs predating schema.sql baseline #225.
  {
    const rcols = db.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
    if (!rcols.includes('showsPlanningCard')) db.exec('ALTER TABLE resources ADD COLUMN showsPlanningCard INTEGER NOT NULL DEFAULT 0');
    if (!rcols.includes('hourlyEveningStart')) db.exec('ALTER TABLE resources ADD COLUMN hourlyEveningStart TEXT');
    if (!rcols.includes('hourlyEveningRate')) db.exec('ALTER TABLE resources ADD COLUMN hourlyEveningRate REAL NOT NULL DEFAULT 0');
    if (!rcols.includes('hourlyExternalDayRate')) db.exec('ALTER TABLE resources ADD COLUMN hourlyExternalDayRate REAL NOT NULL DEFAULT 0');
    if (!rcols.includes('hourlyExternalEveningRate')) db.exec('ALTER TABLE resources ADD COLUMN hourlyExternalEveningRate REAL NOT NULL DEFAULT 0');
    if (!rcols.includes('hourlyDegressiveTiers')) db.exec("ALTER TABLE resources ADD COLUMN hourlyDegressiveTiers TEXT NOT NULL DEFAULT '[]'");
    if (!rcols.includes('bookingHorizonMonths')) db.exec('ALTER TABLE resources ADD COLUMN bookingHorizonMonths INTEGER NOT NULL DEFAULT 3');
    if (!rcols.includes('sessionMaxPeople')) db.exec('ALTER TABLE resources ADD COLUMN sessionMaxPeople INTEGER');
    // specs/resources/per-person-equipment.md rule 1 — the equipment per person of an hourly resource (a catalogue article) and how many units an outside price already includes.
    if (!rcols.includes('equipmentArticleRef')) db.exec('ALTER TABLE resources ADD COLUMN equipmentArticleRef TEXT');
    if (!rcols.includes('equipmentIncludedExternal')) db.exec('ALTER TABLE resources ADD COLUMN equipmentIncludedExternal INTEGER NOT NULL DEFAULT 0');
    ['hourlyNextDayRate', 'hourlyNextEveningRate', 'hourlyExternalNextDayRate', 'hourlyExternalNextEveningRate',
      // The outside customer's weekend grid (specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 1); filled by the hourly-resources migration.
      'hourlyExternalWeekendDayRate', 'hourlyExternalWeekendEveningRate', 'hourlyExternalWeekendNextDayRate', 'hourlyExternalWeekendNextEveningRate',
    ].forEach((column) => {
      if (!rcols.includes(column)) db.exec(`ALTER TABLE resources ADD COLUMN ${column} REAL`);
    });
    // specs/resources/hourly-weekend-window.md rule 1 — the weekend of an hourly resource (JSON window); filled by the hourly-resources migration.
    if (!rcols.includes('hourlyWeekendWindow')) db.exec('ALTER TABLE resources ADD COLUMN hourlyWeekendWindow TEXT');
    const rrcols = db.prepare('PRAGMA table_info(reservation_resources)').all().map((c) => c.name);
    if (!rrcols.includes('sessions')) db.exec('ALTER TABLE reservation_resources ADD COLUMN sessions TEXT');
    // Loop r3 R3-2 — the paid minutes of a bath the line continues (an app order's « rest »): its ranks start after them. NULL = a bath of its own.
    if (!rrcols.includes('rankAfterMinutes')) db.exec('ALTER TABLE reservation_resources ADD COLUMN rankAfterMinutes INTEGER');
  }

  // Thermal model of an hourly resource (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.3).
  // A nordic bath needs a warm-up from cold, and stays usable for a while after a use — which decides
  // whether the next guest only waits the turnover or the whole warm-up. Both default to 0, i.e. the
  // pre-existing availability behaviour, so no configured resource changes until the operator fills
  // them in (§3.3 rule 16).
  {
    const rcols = db.prepare('PRAGMA table_info(resources)').all().map((c) => c.name);
    if (!rcols.includes('heatUpMinutes')) db.exec('ALTER TABLE resources ADD COLUMN heatUpMinutes INTEGER NOT NULL DEFAULT 0');
    if (!rcols.includes('heatRetentionMinutes')) db.exec('ALTER TABLE resources ADD COLUMN heatRetentionMinutes INTEGER NOT NULL DEFAULT 0');
    // specs/resources/hourly-resource-booking-notice.md rule 1 — the notice a customer gives to book the resource cold, in whole hours; 0 = none.
    if (!rcols.includes('bookingNoticeHours')) db.exec('ALTER TABLE resources ADD COLUMN bookingNoticeHours INTEGER NOT NULL DEFAULT 0');
  }

  // Seed default resource: baby bed (global = no resource_properties rows).
  const babyBed = db.prepare(`
  SELECT r.id FROM resources r
  WHERE lower(r.name) = lower('Lit bébé')
    AND NOT EXISTS (SELECT 1 FROM resource_properties rp WHERE rp.resourceId = r.id)
`).get();
  if (!babyBed) {
    db.prepare('INSERT INTO resources (name, quantity, price, note) VALUES (?, ?, ?, ?)')
      .run('Lit bébé', 1, 0, 'Ressource par défaut');
  }
  // Its English name is « Baby bed », and it now lives in the translation catalogue rather than on the
  // row (specs/site/translation-catalogue.md §5 — `defaultTranslations.js`), where the operator can change it.

  // Migration: add missing columns to options table if they don't exist.
  // Silent on steady-state boots (all columns already there). Logs a single summary line on the
  // boots that actually add columns — the operator only hears from us when something changed.
  function migrateOptionsColumns() {
    const NEEDED = [
      ['autoOptionType',          'TEXT'],
      ['autoEnabled',             'INTEGER NOT NULL DEFAULT 0'],
      ['autoPricingMode',         "TEXT NOT NULL DEFAULT 'fixed'"],
      ['autoFullNightThreshold',  'TEXT'],
      ['optionProgressiveTiers',  "TEXT NOT NULL DEFAULT '[]'"],
      // Bath-mat linen option flag (specs/linen/laundry-bath-mat.md §5) — drives the LaundryDayCard like
      // countsAsBedLinen / countsAsBathroomLinen. Brand-new column, absent on pre-feature prod DBs.
      ['countsAsBathMat',         'INTEGER NOT NULL DEFAULT 0'],
      // Client-visibility flag (specs/linen/laundry-bath-mat.md §3 rule 11). Default 1 = shown on every
      // client/operator surface (no behaviour change). 0 = internal-only (laundry + stock only).
      ['displayToClient',         'INTEGER NOT NULL DEFAULT 1'],
      // 2026-07-19 — backfill: breakfastTime lived only in schema.sql (fresh DBs); older DBs relied
      // on the HAS_OPTION_BREAKFAST_TIME guards. Adding it here makes the column universal.
      ['breakfastTime',           "TEXT DEFAULT '09:00'"],
      // Breakfast push notice (specs/sas/sas-breakfast-bread-and-push.md rule 7): the push fires
      // `breakfastNotifyLeadMinutes` before the serving time. Configurable on the breakfast option.
      ['breakfastNotifyLeadMinutes', 'INTEGER NOT NULL DEFAULT 30'],
      // Free-text grouping label (specs/options/option-categories.md §5.1). '' = ungrouped = the historical
      // flat rendering; a non-empty label folds the option into a collapsible section on the fiche
      // and on the public widget.
      ['category',                'TEXT NOT NULL DEFAULT \'\''],
      // Stable identity of a seeded catalogue article (specs/options/option-categories.md §3 rule 23).
      // `autoOptionType` can't serve here: it's a single-valued behaviour discriminator, while the
      // catering seed owns 14 distinct rows with no engine behaviour. Keying on `seedKey` rather
      // than on the title is what lets the operator rename an article without the next boot
      // inserting a duplicate beside it.
      ['seedKey',                 'TEXT NOT NULL DEFAULT \'\''],
      // Pins an option outside its category's collapse (specs/options/option-categories.md §3 rule 9bis).
      // Only meaningful inside a category — an ungrouped option is always visible anyway.
      ['alwaysVisible',           'INTEGER NOT NULL DEFAULT 0'],
      // Marks THE cancellation insurance (specs/payments/cancellation-insurance.md §3 rule 11). Exclusive:
      // one option at most carries it. The public API and the website key on this flag, never on a
      // title, so the operator can rename the article without breaking the booking funnel.
      ['isCancellationInsurance', 'INTEGER NOT NULL DEFAULT 0'],
      // « Commune à tout le séjour » (specs/reservations/composed-stay-shared-options.md rule 1): on a composed fiche the article is one line for the whole stay.
      ['stayWide',                'INTEGER NOT NULL DEFAULT 0'],
      // THE bathrobe (specs/linen/bathrobe-stay-option.md rule 1). Exclusive: one option at most carries it;
      // `autoOptionType = 'bathrobe'` follows it. Typed by the operator's switch, never by the title.
      ['countsAsBathrobe',        'INTEGER NOT NULL DEFAULT 0'],
    ];
    const existing = new Set(db.prepare('PRAGMA table_info(options)').all().map((c) => c.name));
    const added = [];
    for (const [name, type] of NEEDED) {
      if (existing.has(name)) continue;
      try {
        db.exec(`ALTER TABLE options ADD COLUMN ${name} ${type}`);
        added.push(name);
      } catch (e) {
        // Race with a parallel boot that already added the column — harmless, swallow.
        if (!/duplicate column name/i.test(String(e?.message || ''))) {
          console.error(`[migration:options-columns] failed adding ${name}: ${e.message}`);
          throw e;
        }
      }
    }
    if (added.length > 0) {
      console.log(`[migration:options-columns] added ${added.length} column(s): ${added.join(', ')}`);
    }
  }

  migrateOptionsColumns();

  function ensureDefaultTimedOptionsForProperty(propertyId) {
    const pid = Number(propertyId);
    if (!Number.isFinite(pid) || pid <= 0) return;

    // Their English names live in the translation catalogue (specs/site/translation-catalogue.md §5 —
    // `defaultTranslations.js`), filled in on the boot that follows this seed.
    const defaults = [
      {
        autoOptionType: 'early_check_in',
        title: 'Arrivée anticipée',
        description: "Option automatique si arrivée avant l'heure par défaut",
        autoEnabled: 1,
        autoPricingMode: 'proportional',
        autoFullNightThreshold: '10:00',
      },
      {
        autoOptionType: 'late_check_out',
        title: 'Départ tardif',
        description: "Option automatique si départ après l'heure par défaut",
        autoEnabled: 1,
        autoPricingMode: 'proportional',
        autoFullNightThreshold: '17:00',
      },
    ];

    const findScopedByType = db.prepare(`
    SELECT o.id, o.price, o.autoEnabled, o.autoPricingMode, o.autoFullNightThreshold
    FROM options o
    INNER JOIN property_options po ON po.optionId = o.id
    WHERE po.propertyId = ? AND o.autoOptionType = ?
    LIMIT 1
  `);
    const findGlobalByType = db.prepare(`
    SELECT o.id, o.price, o.autoEnabled, o.autoPricingMode, o.autoFullNightThreshold
    FROM options o
    WHERE o.autoOptionType = ?
      AND NOT EXISTS (SELECT 1 FROM property_options po WHERE po.optionId = o.id)
    LIMIT 1
  `);
    const insertOption = db.prepare(
      // composed-stay-shared-options rule 2 — the arrival and departure articles of a property created after the seed are stay-wide from birth.
      `INSERT INTO options (title, description, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold, stayWide)
     VALUES (?, ?, 'per_stay', 0, ?, ?, ?, ?, 1)`);
    const insertLink = db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (?, ?)');
    const upgradeLegacyTimedOption = db.prepare(`
    UPDATE options
    SET
      autoEnabled = 1,
      autoPricingMode = 'proportional',
      autoFullNightThreshold = COALESCE(NULLIF(autoFullNightThreshold, ''), ?)
    WHERE id = ?
  `);
    const tx = db.transaction(() => {
      for (const def of defaults) {
        const existing = findScopedByType.get(pid, def.autoOptionType);
        const globalExisting = existing ? null : findGlobalByType.get(def.autoOptionType);
        const candidate = existing || globalExisting;

        if (candidate) {
          const isLegacyDisabledFixedZero = Number(candidate.autoEnabled || 0) !== 1
            && String(candidate.autoPricingMode || 'fixed') === 'fixed'
            && Number(candidate.price || 0) === 0;
          if (isLegacyDisabledFixedZero) {
            upgradeLegacyTimedOption.run(def.autoFullNightThreshold, Number(candidate.id));
          }
          continue;
        }

        const created = insertOption.run(
          def.title,
          def.description,
          def.autoOptionType,
          Number(def.autoEnabled || 0),
          def.autoPricingMode || 'fixed',
          def.autoFullNightThreshold,
        );
        insertLink.run(pid, Number(created.lastInsertRowid));
      }
    });

    tx();
  }

  // ---------- ICAL EXPORT TOKENS ----------
  db.exec(`
  CREATE TABLE IF NOT EXISTS ical_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL UNIQUE,
    token TEXT NOT NULL UNIQUE,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  )
`);

  // Verify ical_tokens columns
  const icalTokenCols = db.prepare("PRAGMA table_info(ical_tokens)").all().map(c => c.name);
  if (icalTokenCols.length > 0 && !icalTokenCols.includes('updatedAt')) {
    db.exec("ALTER TABLE ical_tokens ADD COLUMN updatedAt TEXT DEFAULT (datetime('now'))");
  }


  // Migrate app_settings columns if needed
  (function migrateAppSettings() {
    const asCols = db.prepare("PRAGMA table_info(app_settings)").all().map(c => c.name);
    if (asCols.length === 0) return; // table doesn't exist yet
    if (!asCols.includes('quoteValidityDays')) {
      db.exec("ALTER TABLE app_settings ADD COLUMN quoteValidityDays INTEGER DEFAULT 30");
    }
    if (!asCols.includes('companyLogoPath')) {
      db.exec("ALTER TABLE app_settings ADD COLUMN companyLogoPath TEXT DEFAULT ''");
    }
    // specs/emails/guest-email-branding.md §5 — NULL = no night logo / Maison's colour.
    for (const col of ['companyLogoDarkPath', 'emailColorPage', 'emailColorAccent', 'emailColorLink']) {
      if (!asCols.includes(col)) db.exec(`ALTER TABLE app_settings ADD COLUMN ${col} TEXT`);
    }
  })();

  function generateDevisNumber() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `${year}-${month}-`;
    const existing = db.prepare(
      "SELECT devisNumber FROM reservations WHERE kind = 'devis' AND devisNumber LIKE ? ORDER BY devisNumber DESC LIMIT 1"
    ).get(`${prefix}%`);
    let increment = 1;
    if (existing) {
      const parts = existing.devisNumber.split('-');
      increment = parseInt(parts[2] || '0', 10) + 1;
    }
    // A number retired by a deleted devis is never handed out again (specs/site/public-request-abuse-and-grouping.md
    // rules 10 and 35): a quote number may have gaps, not repeats.
    const retired = db.prepare('SELECT lastIncrement FROM devis_number_retired WHERE prefix = ?').get(prefix);
    if (retired && Number(retired.lastIncrement) >= increment) increment = Number(retired.lastIncrement) + 1;
    return `${prefix}${String(increment).padStart(3, '0')}`;
  }

  db.exec(`
  CREATE TABLE IF NOT EXISTS devis_number_retired (
    prefix        TEXT PRIMARY KEY,
    lastIncrement INTEGER NOT NULL
  );
  -- specs/site/public-request-abuse-and-grouping.md rules 10 and 35 (audit R34b N3-2): every deleted devis retires its
  -- number, whatever deleted it (« Supprimer… », the purge of untouched website requests, a client's or a logement's
  -- cascade), so generateDevisNumber never hands it out again.
  CREATE TRIGGER IF NOT EXISTS devis_number_retire_on_delete
  AFTER DELETE ON reservations
  WHEN OLD.kind = 'devis' AND OLD.devisNumber GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9]*'
  BEGIN
    INSERT INTO devis_number_retired (prefix, lastIncrement)
      VALUES (substr(OLD.devisNumber, 1, 8), CAST(substr(OLD.devisNumber, 9) AS INTEGER))
      ON CONFLICT(prefix) DO UPDATE SET lastIncrement = MAX(lastIncrement, excluded.lastIncrement);
  END;
  -- specs/reservations/reservation-number-and-search.md rule 18 (loop r1, C15): a deleted stay retires its generated number
  -- (AAAAMM + digits), so nextNumberForPrefix never hands it to the next stay — the e-mails print it and the reconciliation reads it.
  CREATE TABLE IF NOT EXISTS reservation_number_retired (
    prefix        TEXT PRIMARY KEY,
    lastIncrement INTEGER NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS reservation_number_retire_on_delete
  AFTER DELETE ON reservations
  WHEN OLD.reservationNumber GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9]*'
    AND substr(OLD.reservationNumber, 7) NOT GLOB '*[^0-9]*'
  BEGIN
    INSERT INTO reservation_number_retired (prefix, lastIncrement)
      VALUES (substr(OLD.reservationNumber, 1, 6), CAST(substr(OLD.reservationNumber, 7) AS INTEGER))
      ON CONFLICT(prefix) DO UPDATE SET lastIncrement = MAX(lastIncrement, excluded.lastIncrement);
  END;
  -- Operator notifications grouped by window (utils/notificationDigest.js,
  -- specs/site/public-request-abuse-and-grouping.md rule 9): the first event of a window is mailed at once,
  -- the next ones wait here for the summary. In the database so a restart neither loses nor repeats it.
  CREATE TABLE IF NOT EXISTS notification_digest_windows (
    digestKey       TEXT PRIMARY KEY,
    windowStartedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notification_digest_items (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    digestKey TEXT NOT NULL,
    refId     INTEGER,
    kind      TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    takenAt   TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_notification_digest_items_key ON notification_digest_items (digestKey, id);
`);
  // `takenAt`: a summary being sent; the rows go only once it left (review of PR #805).
  if (!db.prepare('PRAGMA table_info(notification_digest_items)').all().some((c) => c.name === 'takenAt')) {
    db.exec('ALTER TABLE notification_digest_items ADD COLUMN takenAt TEXT');
  }

  db.generateDevisNumber = generateDevisNumber;

  // Initialize default timed options for existing properties when schema supports it.
  // Silent when the schema isn't ready or the property table is empty; surfaces a count line
  // only on boots that actually initialised. Real errors bubble up via console.error.
  try {
    const optionColumns = db.prepare('PRAGMA table_info(options)').all().map((col) => col.name);
    const requiredTimedColumns = ['autoOptionType', 'autoEnabled', 'autoPricingMode', 'autoFullNightThreshold'];
    const hasTimedColumns = requiredTimedColumns.every((name) => optionColumns.includes(name));
    if (hasTimedColumns) {
      const propertyIds = db.prepare('SELECT id FROM properties').all().map((row) => Number(row.id));
      propertyIds.forEach((propertyId) => ensureDefaultTimedOptionsForProperty(propertyId));
      if (propertyIds.length > 0) {
        console.log(`[seed:timed-options] checked ${propertyIds.length} property(ies)`);
      }
    }
  } catch (error) {
    console.error(`[seed:timed-options] failed: ${error.message}`);
  }

  db.ensureDefaultTimedOptionsForProperty = ensureDefaultTimedOptionsForProperty;

  // ---------- Default "Linge de lit" auto-option (specs/linen/weekly-bed-linen-tracking.md) ----------
  // Unlike early_check_in / late_check_out (which are seeded per-property and linked through
  // property_options), the bed-linen option is a GLOBAL toggleable option Adrien adds manually
  // to a reservation. It also carries `countsAsBedLinen = 1` so it drives the LaundryDayCard
  // out of the box.
  //
  // Non-destructive rules — both must hold for the seed to insert:
  //   1. No option already carries `autoOptionType = 'bed_linen'` (idempotency across boots).
  //   2. No option already carries `countsAsBedLinen = 1` (some prod servers have an existing
  //      manual "Linge de lit" option Adrien already adopted by ticking the new flag — we must
  //      NOT add a duplicate alongside it).
  //
  // If only the manual option exists (countsAsBedLinen=1 without the autoOptionType marker), the
  // seed is skipped on purpose: the operator's customised option keeps priority. They can later
  // either: rename it to keep working as-is, or delete it + run `npm run reset-admin`-style
  // cleanup (out of scope here — manual edit suffices). Documented in the spec.
}

module.exports = { run: runDevisReservationFusion };
