/**
 * Columns the baseline replay cannot add to an existing table, then the calendar notes, establishment closures, app settings and users tables with their later columns, the property deposit switch and the direct-payment policy.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runCoreTablesAndUsers(db) {
  // The tourist tax as stored the moment the arrival complement was collected (specs/reservations/reservation-save-keeps-pricing.md rule 4):
  // stamped by the triggers of schema.sql in the statement that flips `complementPaid`. The column must exist
  // before any boot migration touches `complementPaid`, so an upgraded database gets it right after the
  // baseline pass (a fresh one already has it). NULL on rows collected before it existed.
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementCollectedTax')) {
    db.exec('ALTER TABLE reservations ADD COLUMN complementCollectedTax REAL');
  }

  // specs/accounting/accounting-books-the-money-collected.md rules 16-17 — what a booked entry holds beyond the live lines: the split
  // of the arrival complement frozen at its flip, the contribs of paid lines since removed. Additive and nullable: NULL is
  // « nothing stored », and every reader then behaves as before them.
  for (const column of ['complementPaidSplit', 'removedLineContribs']) {
    if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === column)) {
      db.exec(`ALTER TABLE reservations ADD COLUMN ${column} TEXT`);
    }
  }

  // specs/sas/arrival-departure-sas.md rule 31 — « Non » on the check-in's caution page: no caution is taken for this stay. A
  // marker, not an amount: the caution stays live from the property until received (specs/payments/caution-live-from-property.md),
  // and the effective amount reads 0 while the marker is set. Additive, 0 = the caution is asked as before.
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'cautionWaived')) {
    db.exec('ALTER TABLE reservations ADD COLUMN cautionWaived INTEGER NOT NULL DEFAULT 0');
  }

  // specs/guest-app/guest-app-arrival-time.md rules 6 and 16 — « Arrivée au plus tard » of each lodging (17:00 by default, the default arrival when that is later) and the
  // hour an early-arrival surcharge was paid or became due for: the engine bills the early option on the earlier of it and `checkInTime`.
  if (!db.prepare('PRAGMA table_info(properties)').all().some((c) => c.name === 'latestCheckIn')) {
    db.exec("ALTER TABLE properties ADD COLUMN latestCheckIn TEXT DEFAULT '17:00'");
  }
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'earlyArrivalDueTime')) {
    db.exec('ALTER TABLE reservations ADD COLUMN earlyArrivalDueTime TEXT');
  }

  // specs/devis/devis-discount-line.md rule 1 — the one stay discount (`percent` | `amount`, its value, an optional label), NULL when the stay has none.
  // `stayDiscountAmount` (TTC taken off, to the cent) and `stayDiscountShares` (JSON { accommodation, options, resources }, summing to the amount) are what a save
  // persists of its money (rule 7); NULL while the stay has no discount.
  for (const [column, type] of [['stayDiscountMode', 'TEXT'], ['stayDiscountValue', 'REAL'], ['stayDiscountLabel', 'TEXT'], ['stayDiscountAmount', 'REAL'], ['stayDiscountShares', 'TEXT']]) {
    if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === column)) {
      db.exec(`ALTER TABLE reservations ADD COLUMN ${column} ${type}`);
    }
  }

  // specs/platforms/ical-date-change-auto-approval.md §5 — « Montants à mettre à jour » rides on the drift row: NULL while the
  // stay's platform amounts are still to update. Past approvals are backfilled with their own acknowledgement so they do not flood the alert.
  if (!db.prepare('PRAGMA table_info(ical_date_drift_alerts)').all().some((c) => c.name === 'amountsUpdatedAt')) {
    db.exec('ALTER TABLE ical_date_drift_alerts ADD COLUMN amountsUpdatedAt TEXT');
    db.exec('UPDATE ical_date_drift_alerts SET amountsUpdatedAt = acknowledgedAt WHERE acknowledgedAt IS NOT NULL');
  }

  // ---------- CALENDAR NOTES ----------
  db.exec(`
  CREATE TABLE IF NOT EXISTS calendar_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER NOT NULL,
    date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    UNIQUE(propertyId, date)
  )
`);

  // ---------- ESTABLISHMENT CLOSURES ----------
  // Global (propertyId IS NULL) or per-property (propertyId NOT NULL) closure periods.
  // Used to block reservations and visualize unavailable ranges on the calendar.
  db.exec(`
  CREATE TABLE IF NOT EXISTS establishment_closures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    propertyId INTEGER,
    label TEXT NOT NULL DEFAULT 'Fermeture établissement',
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
  )
`);

  // specs/linen/laundry-bath-mat.md §5 — per-property bath-mat quantity for the "Tapis de bain" option.
  // Mirror of property_option_prices: an absent row means quantity 0 for that property. Additive,
  // starts empty, no data migration.
  db.exec(`
  CREATE TABLE IF NOT EXISTS property_option_bath_mats (
    propertyId INTEGER NOT NULL,
    optionId   INTEGER NOT NULL,
    quantity   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (propertyId, optionId),
    FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (optionId)   REFERENCES options(id)    ON DELETE CASCADE
  )
`);

  // The laundry tables (skips, manual additions, extra trips) belong to the `linen` plugin and are
  // created by its migrations (specs/plugins/plugins-phase-2-hosts.md rule 29).

  // ---------- APP SETTINGS ----------
  db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    googleCalendarId TEXT DEFAULT '',
    companyName TEXT DEFAULT '',
    companyAddress TEXT DEFAULT '',
    companyEmail TEXT DEFAULT '',
    companyPhone TEXT DEFAULT '',
    companySiret TEXT DEFAULT '',
    companyTva TEXT DEFAULT '',
    companyIban TEXT DEFAULT '',
    companyBic TEXT DEFAULT '',
    companyBankName TEXT DEFAULT '',
    quoteFooterText TEXT DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  )
`);
  db.prepare('INSERT OR IGNORE INTO app_settings (id) VALUES (1)').run();

  // ---------- USERS (auth) ----------
  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    passwordHash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    mustChangePassword INTEGER NOT NULL DEFAULT 0,
    isActive INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now'))
  )
`);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_email ON users(email)');

  // ----- USERS: identity columns + role join table migration (specs/hosting/admin-account-management.md) -----
  // 1. Idempotent ADD COLUMN for the 4 new identity fields + lastLoginAt (created tomorrow on first login).
  const usersCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  const tryAddUsersCol = (col, sql) => {
    if (!usersCols.includes(col)) {
      try { db.exec(sql); } catch (e) {
        if (!String(e?.message || '').includes('duplicate column name')) throw e;
      }
    }
  };
  tryAddUsersCol('firstName',   "ALTER TABLE users ADD COLUMN firstName TEXT NOT NULL DEFAULT ''");
  tryAddUsersCol('lastName',    "ALTER TABLE users ADD COLUMN lastName TEXT NOT NULL DEFAULT ''");
  tryAddUsersCol('companyName', "ALTER TABLE users ADD COLUMN companyName TEXT NOT NULL DEFAULT ''");
  tryAddUsersCol('notes',       "ALTER TABLE users ADD COLUMN notes TEXT NOT NULL DEFAULT ''");
  tryAddUsersCol('lastLoginAt', 'ALTER TABLE users ADD COLUMN lastLoginAt TEXT');
  // 2026-06-02 — stamped by `updateUser` when the email is changed. Compared to `lastLoginAt` to know
  // if the operator has logged in with the new address at least once (drives the persistent
  // "vérifier votre nouvelle adresse" banner; clears the banner once `lastLoginAt > emailChangedAt`).
  tryAddUsersCol('emailChangedAt', 'ALTER TABLE users ADD COLUMN emailChangedAt TEXT');

  // 2. Join table for multi-role. FK cascade so hardDelete on users wipes the rows.
  db.exec(`
  CREATE TABLE IF NOT EXISTS user_roles (
    userId INTEGER NOT NULL,
    role TEXT NOT NULL,
    PRIMARY KEY (userId, role),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  )
`);

  // 3. Seed the default admin on first launch (before backfilling roles, so the seed's row is also
  // migrated to user_roles in step 4). The default password only unlocks the "set your password" screen
  // (mustChangePassword = 1) — see specs/hosting/security-auth-encryption.md.
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
    const { DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_PASSWORD } = require('../../domains/settings/constants/authDefaults');
    const { hashPassword } = require('../../domains/settings/utils/passwordHash');
    // Insert with whatever set of columns currently exists. On a fresh install the legacy `role`
    // column is still present (CREATE TABLE above defines it); we write 'admin' there and step 4
    // moves it into the join table before step 5 drops the column.
    const hasRole = db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'role');
    if (hasRole) {
      db.prepare("INSERT INTO users (email, passwordHash, role, mustChangePassword) VALUES (?, ?, 'admin', 1)")
        .run(DEFAULT_ADMIN_EMAIL, hashPassword(DEFAULT_ADMIN_PASSWORD));
    } else {
      db.prepare('INSERT INTO users (email, passwordHash, mustChangePassword) VALUES (?, ?, 1)')
        .run(DEFAULT_ADMIN_EMAIL, hashPassword(DEFAULT_ADMIN_PASSWORD));
      const adminId = db.prepare('SELECT id FROM users WHERE email = ?').get(DEFAULT_ADMIN_EMAIL).id;
      db.prepare('INSERT OR IGNORE INTO user_roles (userId, role) VALUES (?, ?)').run(adminId, 'admin');
    }
    console.log('[seed:admin] default admin created — change the password on first login');
  }

  // 4. Backfill user_roles from users.role for legacy installs. One-shot guard: only runs if the join
  // table is empty AND the legacy column is still present.
  {
    const stillHasRole = db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'role');
    const joinEmpty = db.prepare('SELECT COUNT(*) AS n FROM user_roles').get().n === 0;
    if (stillHasRole && joinEmpty) {
      db.exec(`
      INSERT INTO user_roles (userId, role)
      SELECT id, role FROM users WHERE role IS NOT NULL AND trim(role) <> ''
    `);
    }
  }

  // 5. Drop the legacy single-role column (better-sqlite3 v11 supports ALTER TABLE DROP COLUMN
  // natively — confirmed by utils/clientPhoneMigration.js and utils/resourcePropertyMigration.js).
  {
    const stillHasRole = db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'role');
    if (stillHasRole) {
      db.exec('ALTER TABLE users DROP COLUMN role');
    }
  }

  // Per-client email language (specs/emails/email-client-language-and-fiche-polish.md). Additive; existing rows
  // backfill to 'fr' via the DEFAULT clause. Drives the language of every email sent to the client.
  {
    const clientCols = db.prepare('PRAGMA table_info(clients)').all().map((c) => c.name);
    if (!clientCols.includes('emailLanguage')) {
      db.exec("ALTER TABLE clients ADD COLUMN emailLanguage TEXT NOT NULL DEFAULT 'fr'");
    }
  }

  // Migrate app_settings company columns
  const appSettingsCols = db.prepare("PRAGMA table_info(app_settings)").all().map(c => c.name);
  const tryAddAppSettingsCol = (col, sql) => {
    if (!appSettingsCols.includes(col)) {
      try { db.exec(sql); } catch (e) {
        if (!String(e?.message || '').includes('duplicate column name')) throw e;
      }
    }
  };
  tryAddAppSettingsCol('companyName', "ALTER TABLE app_settings ADD COLUMN companyName TEXT DEFAULT ''");
  tryAddAppSettingsCol('companyAddress', "ALTER TABLE app_settings ADD COLUMN companyAddress TEXT DEFAULT ''");
  // specs/emails/session-confirmation-warm-and-calendar.md rule 13 — the house's GPS position, « lat, lng », for the pin and the travel time of the calendar invitations.
  tryAddAppSettingsCol('companyPosition', "ALTER TABLE app_settings ADD COLUMN companyPosition TEXT NOT NULL DEFAULT ''");
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 15 — the contacts the guest app shows, and the destination it opens (name, Google place id; the position is `companyPosition`).
  tryAddAppSettingsCol('guestContactsJson', "ALTER TABLE app_settings ADD COLUMN guestContactsJson TEXT NOT NULL DEFAULT '[]'");
  tryAddAppSettingsCol('arrivalName', "ALTER TABLE app_settings ADD COLUMN arrivalName TEXT NOT NULL DEFAULT ''");
  tryAddAppSettingsCol('arrivalGooglePlaceId', "ALTER TABLE app_settings ADD COLUMN arrivalGooglePlaceId TEXT NOT NULL DEFAULT ''");
  tryAddAppSettingsCol('companyEmail', "ALTER TABLE app_settings ADD COLUMN companyEmail TEXT DEFAULT ''");
  tryAddAppSettingsCol('companyPhone', "ALTER TABLE app_settings ADD COLUMN companyPhone TEXT DEFAULT ''");
  tryAddAppSettingsCol('companySiret', "ALTER TABLE app_settings ADD COLUMN companySiret TEXT DEFAULT ''");
  tryAddAppSettingsCol('companyTva', "ALTER TABLE app_settings ADD COLUMN companyTva TEXT DEFAULT ''");
  tryAddAppSettingsCol('companyIban', "ALTER TABLE app_settings ADD COLUMN companyIban TEXT DEFAULT ''");
  tryAddAppSettingsCol('companyBic', "ALTER TABLE app_settings ADD COLUMN companyBic TEXT DEFAULT ''");
  tryAddAppSettingsCol('companyBankName', "ALTER TABLE app_settings ADD COLUMN companyBankName TEXT DEFAULT ''");
  tryAddAppSettingsCol('quoteFooterText', "ALTER TABLE app_settings ADD COLUMN quoteFooterText TEXT DEFAULT ''");
  // 2026-06-06 — English-language footer for the bilingual devis PDF
  // (specs/devis/devis-english-language.md §3 rule 11). Optional — empty defaults to the static
  // English text in devisPdfLabels.
  tryAddAppSettingsCol('quoteFooterTextEn', "ALTER TABLE app_settings ADD COLUMN quoteFooterTextEn TEXT DEFAULT ''");

  // Global VAT rate (single-rate model — specs/accounting/single-vat-rate.md §5). The previous 2-rate model
  // (accommodation 10 % / standard 20 %) was collapsed because every revenue stream on GuestFlow
  // is invoiced under the reduced 10 % rate. Backfill (further down) seeds `vatRate` from the
  // legacy `vatRateAccommodation` (which prod has at 10 %), then DROP the two legacy columns.
  tryAddAppSettingsCol('vatRateAccommodation', "ALTER TABLE app_settings ADD COLUMN vatRateAccommodation REAL DEFAULT 10");
  tryAddAppSettingsCol('vatRateStandard', "ALTER TABLE app_settings ADD COLUMN vatRateStandard REAL DEFAULT 20");
  tryAddAppSettingsCol('vatRate', "ALTER TABLE app_settings ADD COLUMN vatRate REAL NOT NULL DEFAULT 10");
  // 2026-08-12 — accounting closing month (specs/accounting/fiscal-year-and-nights-sold.md §5). The exercise ends
  // on the last day of this month and starts the day after: 9 → 1 Oct … 30 Sep. Default 12 = calendar
  // year, i.e. exactly the behaviour of every annual figure before this spec, so existing rows keep
  // reading the same way until the operator changes it.
  tryAddAppSettingsCol('fiscalYearEndMonth', "ALTER TABLE app_settings ADD COLUMN fiscalYearEndMonth INTEGER NOT NULL DEFAULT 12");
  // 2026-11-18 — how far ahead the public may book a lodging, in months (specs/gift-vouchers/gift-voucher-campaigns.md rule 51).
  // It replaces the 730 days the public API hard-coded: existing installs move to 12 months.
  tryAddAppSettingsCol('bookingHorizonMonths', "ALTER TABLE app_settings ADD COLUMN bookingHorizonMonths INTEGER NOT NULL DEFAULT 12");
  // Annual revenue goal per exercise, JSON `{ "<exercise key>": amount }` (specs/accounting/finance-dashboard-redesign.md
  // §5). NULL = no goal anywhere, which is what every existing install starts with.
  tryAddAppSettingsCol('revenueGoals', "ALTER TABLE app_settings ADD COLUMN revenueGoals TEXT");
  // The franchise threshold the operator types (specs/accounting/vat-optional-mode.md rule 36): euros, NULL = not set,
  // and the day it was last changed. Nothing is shipped: every existing install starts without one.
  tryAddAppSettingsCol('vatFranchiseThreshold', "ALTER TABLE app_settings ADD COLUMN vatFranchiseThreshold REAL");
  tryAddAppSettingsCol('vatFranchiseThresholdSetAt', "ALTER TABLE app_settings ADD COLUMN vatFranchiseThresholdSetAt TEXT");
  // SMTP for the account-management password-by-email flow (specs/hosting/admin-account-management.md).
  // Password stored encrypted (AES-256-GCM via utils/encryption.js) — never logged or returned in cleartext.
  tryAddAppSettingsCol('smtpHost',              "ALTER TABLE app_settings ADD COLUMN smtpHost TEXT DEFAULT ''");
  tryAddAppSettingsCol('smtpSecure',            "ALTER TABLE app_settings ADD COLUMN smtpSecure INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('smtpUsername',          "ALTER TABLE app_settings ADD COLUMN smtpUsername TEXT DEFAULT ''");
  tryAddAppSettingsCol('smtpPasswordEncrypted', "ALTER TABLE app_settings ADD COLUMN smtpPasswordEncrypted TEXT DEFAULT ''");
  tryAddAppSettingsCol('smtpFromEmail',         "ALTER TABLE app_settings ADD COLUMN smtpFromEmail TEXT DEFAULT ''");
  tryAddAppSettingsCol('smtpFromName',          "ALTER TABLE app_settings ADD COLUMN smtpFromName TEXT DEFAULT ''");
  tryAddAppSettingsCol('publicUrl',             "ALTER TABLE app_settings ADD COLUMN publicUrl TEXT DEFAULT ''");
  // 2026-06-11 — booking notifications (specs/site/site-booking-notifications.md §5). Master switch
  // (default ON) + the address notifications are sent TO. Sender stays smtpFromEmail; an empty
  // recipient falls back to smtpFromEmail. The email link reuses the existing `publicUrl`.
  tryAddAppSettingsCol('notificationsEnabled',      "ALTER TABLE app_settings ADD COLUMN notificationsEnabled INTEGER NOT NULL DEFAULT 1");
  tryAddAppSettingsCol('notificationRecipientEmail', "ALTER TABLE app_settings ADD COLUMN notificationRecipientEmail TEXT DEFAULT ''");
  // Per-channel switch for the new-iCal-reservation email (specs/site/site-booking-notifications.md §3 rule 9b).
  // ON by default (= prior behaviour); OFF stops only the platform-reservation email.
  tryAddAppSettingsCol('notifyIcalReservationEnabled', "ALTER TABLE app_settings ADD COLUMN notifyIcalReservationEnabled INTEGER NOT NULL DEFAULT 1");
  // 2026-06-02 — bed-linen tracking (specs/linen/weekly-bed-linen-tracking.md). Day of week (0=Sun..6=Sat)
  // when Adrien drops the dirty linen at the laundry. Drives the LaundryDayCard on PlanningPage.
  // Default 2 (Tuesday) reflects current practice.
  tryAddAppSettingsCol('laundryWeekday',        "ALTER TABLE app_settings ADD COLUMN laundryWeekday INTEGER NOT NULL DEFAULT 2");
  // Linen inventory & shortage tracking (specs/linen/linen-inventory-shortage-tracking.md §5).
  // 6 integer columns ≥ 0, default 0 (= "type not tracked"). Stock is global across all
  // properties — the simulation aggregates demand against these single numbers.
  tryAddAppSettingsCol('bedLinenStockSingle', "ALTER TABLE app_settings ADD COLUMN bedLinenStockSingle INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('bedLinenStockDouble', "ALTER TABLE app_settings ADD COLUMN bedLinenStockDouble INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('bedLinenStockBaby',   "ALTER TABLE app_settings ADD COLUMN bedLinenStockBaby   INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('towelStockLarge',     "ALTER TABLE app_settings ADD COLUMN towelStockLarge     INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('towelStockMedium',    "ALTER TABLE app_settings ADD COLUMN towelStockMedium    INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('towelStockSmall',     "ALTER TABLE app_settings ADD COLUMN towelStockSmall     INTEGER NOT NULL DEFAULT 0");
  // Bath mat as a 7th linen type (specs/linen/laundry-bath-mat.md §5). Stock shared across properties,
  // 0 = "type not tracked", same convention as the other six.
  tryAddAppSettingsCol('towelStockBathMat',   "ALTER TABLE app_settings ADD COLUMN towelStockBathMat   INTEGER NOT NULL DEFAULT 0");
  tryAddAppSettingsCol('towelStockBathrobe',  "ALTER TABLE app_settings ADD COLUMN towelStockBathrobe  INTEGER NOT NULL DEFAULT 0");
  // Qonto connection (specs/payments/online-payments-qonto.md §3.1). The OAuth client id/secret live in
  // .env.local; these columns hold the per-connection OAuth tokens (AES-256-GCM, masked on read) +
  // non-secret provider-connection metadata.
  tryAddAppSettingsCol('qontoAccessTokenEncrypted',  "ALTER TABLE app_settings ADD COLUMN qontoAccessTokenEncrypted  TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoRefreshTokenEncrypted', "ALTER TABLE app_settings ADD COLUMN qontoRefreshTokenEncrypted TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoTokenExpiresAt',        "ALTER TABLE app_settings ADD COLUMN qontoTokenExpiresAt        TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoConnectionId',          "ALTER TABLE app_settings ADD COLUMN qontoConnectionId          TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoConnectionStatus',      "ALTER TABLE app_settings ADD COLUMN qontoConnectionStatus      TEXT DEFAULT 'not_connected'");
  tryAddAppSettingsCol('qontoConnectedAt',           "ALTER TABLE app_settings ADD COLUMN qontoConnectedAt           TEXT DEFAULT ''");
  // 2026-09-07 — Qonto configurable from the interface (specs/settings/qonto-settings-in-app.md §5). The
  // application credentials leave .env.local so a secret Qonto regenerates can be rotated without a
  // shell; the health columns hold what the last REAL call did, so the page stops claiming "Connecté"
  // on the mere presence of a token. Empty means "keep reading the environment" (§3 rule 2).
  tryAddAppSettingsCol('qontoEnvironment',            "ALTER TABLE app_settings ADD COLUMN qontoEnvironment            TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoClientId',               "ALTER TABLE app_settings ADD COLUMN qontoClientId               TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoClientSecretEncrypted',  "ALTER TABLE app_settings ADD COLUMN qontoClientSecretEncrypted  TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoStagingTokenEncrypted',  "ALTER TABLE app_settings ADD COLUMN qontoStagingTokenEncrypted  TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoWebhookSecretEncrypted', "ALTER TABLE app_settings ADD COLUMN qontoWebhookSecretEncrypted TEXT DEFAULT ''");
  tryAddAppSettingsCol('publicSiteOrigin',            "ALTER TABLE app_settings ADD COLUMN publicSiteOrigin            TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoLastCheckAt',            "ALTER TABLE app_settings ADD COLUMN qontoLastCheckAt            TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoLastSuccessAt',          "ALTER TABLE app_settings ADD COLUMN qontoLastSuccessAt          TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoLastErrorAt',            "ALTER TABLE app_settings ADD COLUMN qontoLastErrorAt            TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoLastErrorCode',          "ALTER TABLE app_settings ADD COLUMN qontoLastErrorCode          TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoLastErrorMessage',       "ALTER TABLE app_settings ADD COLUMN qontoLastErrorMessage       TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoLastErrorOrigin',        "ALTER TABLE app_settings ADD COLUMN qontoLastErrorOrigin        TEXT DEFAULT ''");
  // 2026-09-16 — the payment-link webhook subscribes itself
  // (specs/settings/settings-one-save-and-automatic-webhook.md §5). Neither column is a secret: an id and a
  // public URL. Together they are the record that lets the check cost zero Qonto calls (rule 10) —
  // empty means "nothing recorded", so the first check after the upgrade asks Qonto once and adopts
  // whatever subscription is already there (rule 8).
  tryAddAppSettingsCol('qontoWebhookSubscriptionId',  "ALTER TABLE app_settings ADD COLUMN qontoWebhookSubscriptionId  TEXT DEFAULT ''");
  tryAddAppSettingsCol('qontoWebhookCallbackUrl',     "ALTER TABLE app_settings ADD COLUMN qontoWebhookCallbackUrl     TEXT DEFAULT ''");
  // 2026-07-18 — Google Calendar OAuth rework (specs/settings/google-calendar-oauth-rework.md §5). The OAuth
  // client id/secret live in .env.local; these columns hold the per-connection refresh token
  // (AES-256-GCM, masked on read) + non-secret connection metadata and last-sync state.
  // `googleLastSyncOk` is tri-state: 1/0/NULL (never ran).
  tryAddAppSettingsCol('googleOAuthRefreshTokenEncrypted', "ALTER TABLE app_settings ADD COLUMN googleOAuthRefreshTokenEncrypted TEXT DEFAULT ''");
  tryAddAppSettingsCol('googleOAuthConnectedEmail',        "ALTER TABLE app_settings ADD COLUMN googleOAuthConnectedEmail        TEXT DEFAULT ''");
  tryAddAppSettingsCol('googleOAuthConnectedAt',           "ALTER TABLE app_settings ADD COLUMN googleOAuthConnectedAt           TEXT DEFAULT ''");
  tryAddAppSettingsCol('googleCalendarSummary',            "ALTER TABLE app_settings ADD COLUMN googleCalendarSummary            TEXT DEFAULT ''");
  tryAddAppSettingsCol('googleLastSyncAt',                 "ALTER TABLE app_settings ADD COLUMN googleLastSyncAt                 TEXT DEFAULT ''");
  tryAddAppSettingsCol('googleLastSyncOk',                 "ALTER TABLE app_settings ADD COLUMN googleLastSyncOk                 INTEGER DEFAULT NULL");
  tryAddAppSettingsCol('googleLastSyncDetail',             "ALTER TABLE app_settings ADD COLUMN googleLastSyncDetail             TEXT DEFAULT ''");
  // A calendar id stored while NO OAuth connection exists is necessarily a leftover from the
  // service-account era (the new picker only writes it once connected). Clearing it forces the
  // post-connect « Configuration en cours » step instead of silently syncing to the old target.
  db.prepare("UPDATE app_settings SET googleCalendarId = '', googleCalendarSummary = '' WHERE id = 1 AND googleCalendarId != '' AND googleOAuthRefreshTokenEncrypted = ''").run();
  if (!appSettingsCols.includes('vatRateAccommodation')) {
    const propColsNow = db.prepare("PRAGMA table_info(properties)").all().map(c => c.name);
    let acc = 10;
    let std = 20;
    if (propColsNow.includes('vatPercentageAccommodation') && propColsNow.includes('vatPercentageOptions')) {
      const anyProp = db.prepare("SELECT vatPercentageAccommodation AS acc, vatPercentageOptions AS std FROM properties ORDER BY id LIMIT 1").get();
      if (anyProp) {
        acc = anyProp.acc != null ? anyProp.acc : 10;
        std = anyProp.std != null ? anyProp.std : 20;
      }
    }
    db.prepare("UPDATE app_settings SET vatRateAccommodation = ?, vatRateStandard = ? WHERE id = 1").run(acc, std);
  }
  // Drop the retired per-property VAT columns — the engine reads only the globals from app_settings.
  {
    const propColsForDrop = db.prepare("PRAGMA table_info(properties)").all().map(c => c.name);
    for (const col of ['vatPercentageAccommodation', 'vatPercentageOptions', 'vatPercentageResources']) {
      if (propColsForDrop.includes(col)) {
        db.exec(`ALTER TABLE properties DROP COLUMN ${col}`);
      }
    }
  }
  // Capacity as ONE total instead of three additive buckets (specs/reservations/property-capacity-single-total.md
  // §5). `maxGuests` counts everyone over 2 (adults + teens + children); `maxBabies` stays separate
  // and out of the total. Backfilled from `maxAdults`, which is the number operators actually used as
  // "how many people fit" — so no property gets tighter than it is today, and every property stops
  // rejecting children (`maxChildren` was 0 on the lodge, blocking 1 adulte + 1 enfant).
  // Driven by PRAGMA so restoring an older backup re-runs add → backfill → drop safely.
  {
    const propColsBefore = db.prepare("PRAGMA table_info(properties)").all().map((c) => c.name);
    if (!propColsBefore.includes('maxGuests')) {
      db.exec('ALTER TABLE properties ADD COLUMN maxGuests INTEGER DEFAULT 2');
      if (propColsBefore.includes('maxAdults')) {
        db.exec('UPDATE properties SET maxGuests = COALESCE(NULLIF(maxAdults, 0), 2)');
      }
    }
    const propColsAfter = db.prepare("PRAGMA table_info(properties)").all().map((c) => c.name);
    for (const col of ['maxAdults', 'maxChildren']) {
      if (propColsAfter.includes(col)) db.exec(`ALTER TABLE properties DROP COLUMN ${col}`);
    }
  }

  // Per-property « Acompte » switch. Born website-only as `publicDepositEnabled`
  // (specs/site/public-online-deposit.md §5), it now governs the acompte everywhere — admin fiches and
  // devis included (specs/payments/property-deposit-switch.md rule 1), so it carries the name it deserves.
  // The RENAME preserves every stored value; `ADD COLUMN` is the fresh-database path.
  {
    const propCols = db.prepare("PRAGMA table_info(properties)").all().map((c) => c.name);
    if (!propCols.includes('depositEnabled')) {
      if (propCols.includes('publicDepositEnabled')) {
        db.exec('ALTER TABLE properties RENAME COLUMN publicDepositEnabled TO depositEnabled');
      } else {
        db.exec('ALTER TABLE properties ADD COLUMN depositEnabled INTEGER NOT NULL DEFAULT 0');
      }
    }
  }

  // specs/payments/quote-full-or-installments.md rules 1-2 — the direct-stay payment policy (general « Acompte » switch, installments on a devis).
  require('../directPaymentMigration').runDirectPaymentMigration(db);
}

module.exports = { run: runCoreTablesAndUsers };
