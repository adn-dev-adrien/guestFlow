const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// DB_PATH env var lets CI/CD point to a persistent location outside the deployment folder.
// PERSISTENT_DB is used by deployment scripts. Falls back to the traditional location so existing dev setups are unaffected.
require('./utils/testProcessIsolation').isolate();
const dbPath = process.env.DB_PATH || process.env.PERSISTENT_DB || path.join(__dirname, '..', 'guestflow.db');
const db = new Database(dbPath);
// Exposed so index.js can surface it in the single boot banner without a second computation.
db.dbPath = dbPath;

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
// Every `db.transaction(fn)()` takes the write lock up front: a read-then-write handler no longer fails with SQLITE_BUSY
// when another connection commits in between (specs/plugins/plugins-phase-3a-online-payment.md rule 29).
require('./utils/immediateTransactions').makeImmediateByDefault(db);


// ---------- SCHEMA (generated baseline — see schema.sql) ----------
// schema.sql reproduces the production schema exactly and is the single source of truth for a
// fresh DB. Executed first so it is authoritative; the guarded seeds/migrations below are then
// no-ops on an up-to-date database (specs/tech/migrations-baseline.md).
//
// ⚠ Sur une base EXISTANTE, le baseline peut legitimement echouer en cours de route, et ce
// n'est pas une anomalie : `CREATE TABLE IF NOT EXISTS` est un no-op sur une table deja
// presente, donc une colonne ajoutee par l'une des migrations gardees plus bas est encore
// absente quand schema.sql atteint l'index qui la reference. exec() interrompt alors TOUT le
// script — et les migrations qui auraient ajoute la colonne ne s'executent jamais.
//
// Constate en production le 2026-08-19 : `CREATE INDEX idx_reservations_cancelled ON
// reservations(cancelledAt)` (schema.sql) s'executait ~1250 lignes AVANT
// `ALTER TABLE reservations ADD COLUMN cancelledAt` (ce fichier). Tout deploiement sur une
// base existante mourait la. Comme le workflow arrete PM2 *avant* les migrations,
// l'application restait a terre jusqu'a ce que quelqu'un ajoute les colonnes a la main.
//
// Correctif : tolerer un baseline partiel ici, laisser tourner les migrations gardees, puis
// REJOUER le baseline en fin de fichier — chaque instruction de schema.sql etant
// `IF NOT EXISTS`, le rejeu est idempotent et cree exactement ce que la premiere passe n'a
// pas pu creer. Si le rejeu echoue encore, l'erreur est reelle et remonte.
const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
let baselineDeferredError = null;
// The columns schema.sql indexes that an older release's tables lack are added first, so a clean upgrade replays
// the baseline whole and boots without the partial-baseline warning (payment_links.provider, 3.21.0 -> 4.0.0).
require('./utils/paymentLinksProviderMigration').migratePaymentLinksToProviders(db);
try {
  db.exec(SCHEMA_SQL);
} catch (err) {
  baselineDeferredError = err;
  console.warn(
    `[schema] baseline applique partiellement (${err.message}) — rejeu prevu apres les migrations gardees.`
  );
}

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
  const { DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_PASSWORD } = require('./constants/authDefaults');
  const { hashPassword } = require('./utils/passwordHash');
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

// specs/payments/quote-full-or-installments.md rules 1-2 — the direct-stay payment policy, one place for the whole establishment:
// `directDepositEnabled` is the general « Acompte » switch (off: no stay, devis or website booking carries an acompte),
// `quoteInstallmentsEnabled` offers the three-installment choice on a devis. An install where a logement already asks an acompte
// starts with the general switch ON, any other with it OFF: nothing changes on the day it is installed.
{
  const settingsCols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  if (!settingsCols.includes('directDepositEnabled')) {
    db.exec('ALTER TABLE app_settings ADD COLUMN directDepositEnabled INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE app_settings SET directDepositEnabled = CASE WHEN EXISTS (SELECT 1 FROM properties WHERE depositEnabled = 1) THEN 1 ELSE 0 END');
  }
  if (!settingsCols.includes('quoteInstallmentsEnabled')) {
    db.exec('ALTER TABLE app_settings ADD COLUMN quoteInstallmentsEnabled INTEGER NOT NULL DEFAULT 0');
  }
}

// ---------- TARIFF RECIPES (specs/tariff-recipes/) ----------
// Every default reproduces the pre-recipe behaviour byte-for-byte: no recipe, per-stay extra guest,
// no welcome-pack add-on, untagged seasons (never touched by an apply), unrestricted changeover,
// net = pricePerNight for the platform grid.
{
  const propCols = db.prepare("PRAGMA table_info(properties)").all().map((c) => c.name);
  const tryAddProp = (col, sql) => { if (!propCols.includes(col)) db.exec(sql); };
  tryAddProp('tariffRecipeId', "ALTER TABLE properties ADD COLUMN tariffRecipeId TEXT DEFAULT ''");
  tryAddProp('tariffRecipeVersion', "ALTER TABLE properties ADD COLUMN tariffRecipeVersion TEXT DEFAULT ''");
  tryAddProp('extraGuestPriceUnit', "ALTER TABLE properties ADD COLUMN extraGuestPriceUnit TEXT DEFAULT 'per_stay'");
  tryAddProp('welcomePackCost', 'ALTER TABLE properties ADD COLUMN welcomePackCost REAL DEFAULT 0');
  tryAddProp('platformCleaningFees', "ALTER TABLE properties ADD COLUMN platformCleaningFees TEXT DEFAULT '[]'");

  const ruleCols = db.prepare("PRAGMA table_info(pricing_rules)").all().map((c) => c.name);
  const tryAddRule = (col, sql) => { if (!ruleCols.includes(col)) db.exec(sql); };
  tryAddRule('seasonKey', 'ALTER TABLE pricing_rules ADD COLUMN seasonKey TEXT DEFAULT NULL');
  tryAddRule('seasonRank', 'ALTER TABLE pricing_rules ADD COLUMN seasonRank INTEGER DEFAULT NULL');
  tryAddRule('netTargetPerNight', 'ALTER TABLE pricing_rules ADD COLUMN netTargetPerNight REAL DEFAULT NULL');
  tryAddRule('extraGuestPrice', 'ALTER TABLE pricing_rules ADD COLUMN extraGuestPrice REAL DEFAULT NULL');
  tryAddRule('extraGuestNetTarget', 'ALTER TABLE pricing_rules ADD COLUMN extraGuestNetTarget REAL DEFAULT NULL');
  tryAddRule('maxNights', 'ALTER TABLE pricing_rules ADD COLUMN maxNights INTEGER DEFAULT NULL');
  tryAddRule('changeoverArrival', 'ALTER TABLE pricing_rules ADD COLUMN changeoverArrival INTEGER DEFAULT NULL');
  tryAddRule('changeoverDeparture', 'ALTER TABLE pricing_rules ADD COLUMN changeoverDeparture INTEGER DEFAULT NULL');
  // specs/pricing/tariff-events-and-extra-guest-tiers.md §5 — the extra-guest supplement as a per-night
  // tier table, JSON, mirroring `progressiveTiers`. NULL = the single `extraGuestPrice` applies,
  // which is what every existing row has: the migration cannot move a price.
  tryAddRule('extraGuestTiers', 'ALTER TABLE pricing_rules ADD COLUMN extraGuestTiers TEXT DEFAULT NULL');

  // specs/pricing/tariff-recipes.md §3.9 rule 52bis — the first N units of an option can be included in
  // the rate (the direct welcome pack's two breakfasts). 0 = nothing free, today's behaviour.
  {
    const priceCols = db.prepare("PRAGMA table_info(property_option_prices)").all().map((c) => c.name);
    if (priceCols.length && !priceCols.includes('freeUnits')) {
      db.exec('ALTER TABLE property_option_prices ADD COLUMN freeUnits REAL NOT NULL DEFAULT 0');
    }
  }

  // specs/pricing/tariff-recipes.md §3.2 rule 12bis — the tariff context a reservation was SOLD under,
  // captured at creation. Nights and option lines were already frozen per date / per line; the
  // property-level tariff (included guests, extra-guest price/unit/tiers, included units per option)
  // was not, so editing an old reservation re-priced it with today's recipe. NULL = a reservation
  // created before this column: it keeps the live behaviour, which is what it has always had.
  {
    const resCols = db.prepare("PRAGMA table_info(reservations)").all().map((c) => c.name);
    if (resCols.length && !resCols.includes('tariffSnapshot')) {
      db.exec('ALTER TABLE reservations ADD COLUMN tariffSnapshot TEXT DEFAULT NULL');

      // ONE-SHOT BACKFILL, in the same boot as the column. Without it the protection would only
      // cover reservations created from here on, and every booking ALREADY SOLD — the ones a recipe
      // change actually threatens — would still be re-priced the next time someone saved it.
      //
      // What is stamped is exact, not approximate: at this instant no recipe has been applied yet
      // (the configure script runs after the deploy), so the property still holds the tariff these
      // reservations were sold under. And the two recipe-era fields provably did not exist for them:
      // `pricing_rules.extraGuestTiers` and `property_option_prices.freeUnits` are introduced by this
      // very migration with NULL / 0, so no existing reservation was ever sold with either.
      //
      // Guarded by the column creation rather than by `WHERE tariffSnapshot IS NULL`, so it can only
      // ever run once and can never stamp a row created later by a path that writes no snapshot.
      const sold = db.prepare(`
        SELECT r.id,
               COALESCE(p.basePriceIncludedGuests, 0) AS includedGuests,
               COALESCE(p.extraGuestPrice, 0)         AS extraGuestPrice,
               COALESCE(p.extraGuestPriceUnit, 'per_stay') AS extraGuestPriceUnit
        FROM reservations r JOIN properties p ON p.id = r.propertyId
      `).all();
      const stamp = db.prepare('UPDATE reservations SET tariffSnapshot = ? WHERE id = ?');
      db.transaction(() => {
        for (const row of sold) {
          stamp.run(JSON.stringify({
            includedGuests: Number(row.includedGuests),
            extraGuestPrice: Number(row.extraGuestPrice),
            extraGuestPriceUnit: row.extraGuestPriceUnit === 'per_night' ? 'per_night' : 'per_stay',
            extraGuestTiers: null,
            freeUnitsByOption: {},
          }), row.id);
        }
      })();
      if (sold.length) console.log(`[tariff-snapshot] ${sold.length} réservation(s) figée(s) au tarif en vigueur`);
    }
  }

  // specs/pricing/tariff-change-journal.md §5 — WHEN the grid changed, and when travellers saw it. Two
  // distinct beats: `recipe` (the apply inside GuestFlow) and `platforms` (the rollout to Lodgify,
  // GreenGo, Abracadaroom, declared by hand because GuestFlow cannot observe it). `occurredAt` is
  // the moment the change took effect, `createdAt` the moment the row was written — a rollout is
  // routinely declared after the fact. Nothing here feeds a price: it is a register.
  db.exec(`
    CREATE TABLE IF NOT EXISTS tariff_change_events (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      propertyId    INTEGER NOT NULL,
      kind          TEXT    NOT NULL,
      recipeId      TEXT    NOT NULL DEFAULT '',
      recipeVersion TEXT    NOT NULL DEFAULT '',
      occurredAt    TEXT    NOT NULL,
      source        TEXT    NOT NULL DEFAULT 'manual',
      note          TEXT    NOT NULL DEFAULT '',
      createdAt     TEXT    DEFAULT (datetime('now')),
      FOREIGN KEY (propertyId) REFERENCES properties(id) ON DELETE CASCADE
    )
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_tariff_change_events_property ON tariff_change_events(propertyId, occurredAt)');

  // RATTRAPAGE (spec rule 11). Before this table existed, the only trace of an apply was
  // `properties.updatedAt` — a column the next property-form save overwrites. Recover it while it is
  // still there, for every property carrying a recipe and holding no event yet.
  //
  // The date is DEDUCED, not observed: `updatedAt` is the property's last modification, which is the
  // apply only if nothing touched the row since. The note says so, so nobody later reads it as a
  // measurement. Guarded by the absence of an event rather than by the table creation, so a property
  // whose recipe is attached later by a script gets caught too.
  {
    const orphans = db.prepare(`
      SELECT p.id, p.tariffRecipeId, p.tariffRecipeVersion, p.updatedAt
      FROM properties p
      WHERE p.tariffRecipeId != ''
        AND NOT EXISTS (SELECT 1 FROM tariff_change_events e WHERE e.propertyId = p.id)
    `).all();
    if (orphans.length) {
      const stamp = db.prepare(`
        INSERT INTO tariff_change_events (propertyId, kind, recipeId, recipeVersion, occurredAt, source, note)
        VALUES (?, 'recipe', ?, ?, ?, 'backfill', ?)
      `);
      db.transaction(() => {
        for (const row of orphans) {
          stamp.run(
            row.id,
            row.tariffRecipeId || '',
            row.tariffRecipeVersion || '',
            row.updatedAt || new Date().toISOString().slice(0, 19).replace('T', ' '),
            "Date déduite de la dernière modification de la fiche logement, pas observée : le journal n'existait pas encore lors de cette application.",
          );
        }
      })();
      console.log(`[tariff-change-journal] ${orphans.length} application(s) de recette rattrapée(s) depuis updatedAt`);
    }
  }
}

// Single-rate VAT migration (specs/accounting/single-vat-rate.md §5). Seeds `vatRate` from the legacy
// accommodation column ONCE (prod has 10 % there → no behavioural surprise), then DROPS the
// two legacy columns. Idempotent: re-runs are no-ops because the legacy columns are absent
// after the first pass. SQLite ≥ 3.35 (well below our Pi version) supports DROP COLUMN.
{
  const cols = db.prepare("PRAGMA table_info(app_settings)").all().map(c => c.name);
  if (cols.includes('vatRate') && cols.includes('vatRateAccommodation')) {
    db.prepare("UPDATE app_settings SET vatRate = COALESCE(vatRateAccommodation, 10) WHERE id = 1").run();
  }
  if (cols.includes('vatRateAccommodation')) {
    db.exec('ALTER TABLE app_settings DROP COLUMN vatRateAccommodation');
  }
  if (cols.includes('vatRateStandard')) {
    db.exec('ALTER TABLE app_settings DROP COLUMN vatRateStandard');
  }
}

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

  const { migrateDevisIntoReservations, assessDevisFusion, dropLegacyDevisTables } = require('./utils/devisFusionMigration');
  // Robust boot decision (works on prod, not just the dev symptom — see assessDevisFusion). A
  // pre-migration `.bak` is written ONLY for the genuine one-time fusion, never on every boot.
  const fusion = assessDevisFusion(db);
  if (fusion.action === 'migrate') {
    try {
      const backupPath = `${dbPath}.pre-devis-fusion-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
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
require('./utils/platformColorBackfill').backfillPlatformColors(db);

// specs/platforms/platforms-and-ical-rework.md — fold the legacy singular "Gîte de France" (slug `gitedefrance`)
// into the canonical plural "Gîtes de France" ("GitesDeFrance"). Same brand, must show as one. Slug-based
// + idempotent (no-op once merged); safe (relabels, drops only empty-URL placeholder duplicates).
try {
  const { mergePlatformDuplicates } = require('./utils/platformMerge');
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

// ---------- PAYMENT SCHEDULE & CANCELLATION ----------
// specs/payments/payment-schedule-and-cancellation.md §5. The acompte stops being derived from the arrival
// date (`depositDaysBefore`) and becomes due `depositDueDays` after the BOOKING; the solde moves to
// 30 days before arrival; an unpaid solde may cost the stay `cancelAfterBalanceDueDays` later.
// Reservations gain a cancellation state — `kind` walks 'reservation' → 'cancelled', which removes
// the row from every operational read at once (they all filter kind = 'reservation') while keeping
// its booked encaissements visible to accounting.
{
  const propCols = db.prepare('PRAGMA table_info(properties)').all().map((c) => c.name);
  const tryAddProp = (col, sql) => { if (!propCols.includes(col)) db.exec(sql); };
  tryAddProp('depositDueDays', 'ALTER TABLE properties ADD COLUMN depositDueDays INTEGER NOT NULL DEFAULT 7');
  tryAddProp('cancelAfterBalanceDueDays', 'ALTER TABLE properties ADD COLUMN cancelAfterBalanceDueDays INTEGER NOT NULL DEFAULT 7');

  const resCols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  const tryAddRes = (col, sql) => { if (!resCols.includes(col)) db.exec(sql); };
  tryAddRes('cancelledAt', 'ALTER TABLE reservations ADD COLUMN cancelledAt TEXT');
  tryAddRes('cancellationReason', 'ALTER TABLE reservations ADD COLUMN cancellationReason TEXT');
  tryAddRes('cancelledBy', 'ALTER TABLE reservations ADD COLUMN cancelledBy INTEGER');
  tryAddRes('paymentAlertSnoozedUntil', 'ALTER TABLE reservations ADD COLUMN paymentAlertSnoozedUntil TEXT');
  // specs/planning/calendar-property-parity.md rule 22 — a duplicate set aside keeps who it duplicates and why.
  tryAddRes('supersededAt', 'ALTER TABLE reservations ADD COLUMN supersededAt TEXT');
  tryAddRes('supersededByReservationId', 'ALTER TABLE reservations ADD COLUMN supersededByReservationId INTEGER');
  tryAddRes('supersededReason', 'ALTER TABLE reservations ADD COLUMN supersededReason TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_cancelled ON reservations(cancelledAt)');

  // specs/payments/reservation-refunds.md rule 6 reading of 2026-11-02 (review of PR #929) — whether a refund was recorded on a
  // stay already cancelled: the order of the two, which `createdAt` and `cancelledAt` only know to the second. Older
  // rows stay NULL and read the clock.
  const refundCols = db.prepare('PRAGMA table_info(reservation_refunds)').all().map((c) => c.name);
  if (refundCols.length > 0 && !refundCols.includes('afterCancellation')) {
    db.exec('ALTER TABLE reservation_refunds ADD COLUMN afterCancellation INTEGER');
  }

  const compCols = db.prepare('PRAGMA table_info(cancellation_compensations)').all().map((c) => c.name);
  if (!compCols.includes('origin')) {
    db.exec("ALTER TABLE cancellation_compensations ADD COLUMN origin TEXT NOT NULL DEFAULT 'platform'");
  }

  if (process.env.SKIP_MIGRATIONS !== 'true') {
    // One-shot: raise the solde deadline to the new 30-day policy. Guarded by `migrations` so an
    // operator who later chooses another value is never overwritten at the next boot.
    const balanceMigration = 'balance_days_before_30_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(balanceMigration)) {
      const changed = db.prepare('UPDATE properties SET balanceDaysBefore = 30 WHERE balanceDaysBefore IS NULL OR balanceDaysBefore < 30').run().changes;
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(balanceMigration);
      if (changed > 0) console.log(`[migration:balance-days-before-30] updated ${changed} property/properties`);
    }
    // `depositDaysBefore` has no reader left (the acompte is anchored on the booking date now).
    // Dropped inside a try/catch: an older SQLite without ALTER TABLE DROP COLUMN simply keeps a
    // dead column, which nothing reads.
    if (propCols.includes('depositDaysBefore')) {
      try { db.exec('ALTER TABLE properties DROP COLUMN depositDaysBefore'); }
      catch (err) { console.warn('[migration:deposit-days-before] column left in place:', err.message); }
    }
  }
}

// ---------- SAS LINES A PLUGIN BILLS ----------
// specs/plugins/plugins-phase-3c-hourly-resources.md rules 6–7 and §5. A custom line the arrival SAS writes
// for a plugin (the evening supplement of an hourly resource) carries `<pluginId>:<key>`, so the
// dialog never takes it for one of its own and a re-commit replaces it. NULL on every other line.
{
  const rcoCols = db.prepare('PRAGMA table_info(reservation_custom_options)').all().map((c) => c.name);
  if (!rcoCols.includes('sasLineKey')) db.exec('ALTER TABLE reservation_custom_options ADD COLUMN sasLineKey TEXT');
}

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
    const { runServedPersonsOptionMigration } = require('./utils/servedPersonsOptionMigration');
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
    const { runSasUpsellOptionMigration } = require('./utils/sasUpsellOptionMigration');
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
    const { runPlatformNamesNormalization } = require('./utils/normalizePlatformNamesMigration');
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
    const { runPlatformSlugDedup } = require('./utils/platformSlugDedupMigration');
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
    const { runClosedFeedMigration } = require('./utils/icalClosedFeed');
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
    const { runForceExtrasComplementOnPlatform } = require('./utils/forceExtrasComplementOnPlatformMigration');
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
    const { runOfferedResourceTotalRepair } = require('./utils/offeredResourceTotalRepair');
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
    const { runNormaliseEmptyPlatformMigration } = require('./utils/normaliseEmptyPlatformMigration');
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
    const { runZeroBedsWhenNoBedLinenMigration } = require('./utils/zeroBedsWhenNoBedLinenMigration');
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
    const { runBackfillPropertyDefaultOptionsMigration } = require('./utils/backfillPropertyDefaultOptionsMigration');
    const tx = db.transaction(() => {
      const { insertedCount } = runBackfillPropertyDefaultOptionsMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      // eslint-disable-next-line no-console
      console.log(`[migration:backfill-property-default-options] inserted ${insertedCount} reservation option(s)`);
    });
    tx();
  }
}

const { ensureDefaultBedLinenOption } = require('./utils/bedLinenSeed');
ensureDefaultBedLinenOption(db);
db.ensureDefaultBedLinenOption = ensureDefaultBedLinenOption;

const { ensureDefaultBathroomLinenOption } = require('./utils/bathroomLinenSeed');
ensureDefaultBathroomLinenOption(db);
db.ensureDefaultBathroomLinenOption = ensureDefaultBathroomLinenOption;

const { ensureDefaultBathMatOption } = require('./utils/bathMatSeed');
ensureDefaultBathMatOption(db);
db.ensureDefaultBathMatOption = ensureDefaultBathMatOption;

// specs/options/breakfast-option-and-planning-card.md §3 rule 1. Same idempotent typed-default
// pattern as the two linen seeds above: ensures the catalog carries exactly one
// `autoOptionType = 'breakfast'` row, promoting any existing operator-created variant
// before inserting a fresh row.
const { ensureDefaultBreakfastOption } = require('./utils/breakfastSeed');
ensureDefaultBreakfastOption(db);
db.ensureDefaultBreakfastOption = ensureDefaultBreakfastOption;

// specs/emails/j1-arrival-reminder-email.md §4.1 — tag the existing "Ménage" option with
// `autoOptionType = 'cleaning'` so the J-1 reminder can detect whether cleaning was booked.
// Promotion only (never creates a row); idempotent; untyped rows only.
const { ensureCleaningOptionTagged } = require('./utils/cleaningOptionSeed');
ensureCleaningOptionTagged(db);
db.ensureCleaningOptionTagged = ensureCleaningOptionTagged;

// specs/payments/cancellation-insurance.md §3.2 — the « Assurance annulation » article, seeded « par nuit »
// and unpriced (0 €) so it stays invisible to guests until Adrien sets its tariff. Keyed by
// `seedKey`, linked to every property on each boot.
const { ensureCancellationInsuranceOption } = require('./utils/cancellationInsuranceSeed');
ensureCancellationInsuranceOption(db);
db.ensureCancellationInsuranceOption = ensureCancellationInsuranceOption;

// specs/options/baby-bed-supplement.md §5 — the « Lit bébé » supplement (5 € per cot, for the stay). Same
// structural contract: keyed by `seedKey`, linked to every property on each boot. Engine-managed
// (`autoOptionType = 'baby_bed'`), so it is derived from the reservation's cot count, never ticked.
const { ensureBabyBedSupplementOption } = require('./utils/babyBedSupplementSeed');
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
    const { runOptionCategoriesMigration } = require('./utils/optionCategoriesMigration');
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
    const { runBreakfastCategoryMigration } = require('./utils/optionCategoriesMigration');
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
    const { seedStayWideOptions } = require('./utils/stayWideOptions');
    const ticked = db.transaction(() => {
      const count = seedStayWideOptions(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    if (ticked > 0) console.log(`[migration:${migrationName}] ${ticked} option(s) ticked « Commune à tout le séjour »`);
  }
}

// ---------- EMAIL AUTOMATION — specs/emails/email-automation.md ----------
// Two tables: `email_templates` (CRUD-able library) + `email_log` (every send attempt,
// regardless of mode). Both idempotent at boot. The `stableKey` column on templates is
// what `defaultEmailTemplatesSeed` uses to detect "already inserted this registry entry"
// — null for operator-created rows, unique-non-null for registry-seeded ones.
db.exec(`
  CREATE TABLE IF NOT EXISTS email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stableKey TEXT UNIQUE,
    name TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    dayOffset INTEGER NOT NULL,
    sendMode TEXT NOT NULL DEFAULT 'manual',
    enabled INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    CHECK (sendMode IN ('auto', 'manual'))
  );
  CREATE INDEX IF NOT EXISTS idx_email_templates_enabled_offset
    ON email_templates(enabled, dayOffset);

  CREATE TABLE IF NOT EXISTS email_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    templateId INTEGER,
    reservationId INTEGER NOT NULL,
    sentAt TEXT NOT NULL DEFAULT (datetime('now')),
    status TEXT NOT NULL,
    errorMessage TEXT DEFAULT '',
    renderedSubject TEXT NOT NULL,
    renderedBody TEXT NOT NULL,
    recipientEmail TEXT NOT NULL DEFAULT '',
    CHECK (status IN ('sent', 'failed', 'acknowledged-skip'))
  );
  CREATE INDEX IF NOT EXISTS idx_email_log_reservation ON email_log(reservationId);
  CREATE INDEX IF NOT EXISTS idx_email_log_status_sent ON email_log(status, sentAt DESC);
  CREATE INDEX IF NOT EXISTS idx_email_log_template_res ON email_log(templateId, reservationId);

  -- Manually-queued emails (specs/emails/manual-email-from-template.md §5). One row per (template,
  -- reservation) pair the operator explicitly asked to send. Merged into the derived pending
  -- list; removed on send / acknowledge. FK cascade cleans up when a template or reservation
  -- is deleted.
  CREATE TABLE IF NOT EXISTS email_manual_queue (
    templateId    INTEGER NOT NULL,
    reservationId INTEGER NOT NULL,
    createdAt     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (templateId, reservationId),
    FOREIGN KEY (templateId)    REFERENCES email_templates(id) ON DELETE CASCADE,
    FOREIGN KEY (reservationId) REFERENCES reservations(id)    ON DELETE CASCADE
  );
`);

// specs/emails/mark-email-sent-manually.md §5 — `channel` records HOW a logged email left: 'smtp'
// (sent by GuestFlow) or 'manual' (operator marked it sent from the platform's messaging).
// Additive, idempotent; historical rows default to 'smtp' (they were SMTP sends).
{
  const emailLogCols = db.prepare('PRAGMA table_info(email_log)').all().map((c) => c.name);
  if (!emailLogCols.includes('channel')) {
    db.exec("ALTER TABLE email_log ADD COLUMN channel TEXT NOT NULL DEFAULT 'smtp'");
  }
}

// Online payment links (specs/payments/online-payments-qonto.md §5). One row per Qonto payment link issued
// for a reservation/devis. `reference` reconciliation is by reservationId; the polling pass reads
// `status='open'` rows and flips them to 'paid'. Amounts are stored in cents (integer, exact).
db.exec(`
  CREATE TABLE IF NOT EXISTS payment_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    type TEXT NOT NULL,
    providerLinkId TEXT,
    url TEXT NOT NULL DEFAULT '',
    amountCents INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'EUR',
    status TEXT NOT NULL DEFAULT 'open',
    providerPaymentId TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    paidAt TEXT,
    expiresAt TEXT,
    CHECK (type IN ('deposit', 'balance', 'full', 'complement')),
    CHECK (status IN ('open', 'paid', 'expired', 'cancelled'))
  );
  CREATE INDEX IF NOT EXISTS idx_payment_links_reservation ON payment_links(reservationId);
  CREATE INDEX IF NOT EXISTS idx_payment_links_status ON payment_links(status);
`);

// Poll cadence stamp (specs/payments/payment-polling-fair-use.md §5). NULL = never polled under the decaying
// cadence, so every existing open link is due once on the first pass after the upgrade.
{
  const plCols = db.prepare('PRAGMA table_info(payment_links)').all().map((c) => c.name);
  if (!plCols.includes('lastPolledAt')) db.exec('ALTER TABLE payment_links ADD COLUMN lastPolledAt TEXT');
  // specs/emails/site-quote-email.md rule 14d — who minted the link: 'site-quote-mail' for the one the quote e-mail created (NULL otherwise).
  if (!plCols.includes('origin')) db.exec('ALTER TABLE payment_links ADD COLUMN origin TEXT');
}

// Provider-neutral payment links (specs/plugins/plugins-phase-3a-online-payment.md rules 6, 8, 20).
require('./utils/paymentLinksProviderMigration').migratePaymentLinksToProviders(db);

// Installment plan of a direct reservation (specs/payments/direct-installments.md §5): payment_links type +
// installmentId, the manual queue's occurrence key, the stay's installment aggregates.
require('./utils/installmentsMigration').migrateInstallmentsSchema(db);

// One payment, several methods (specs/payments/mixed-method-payments.md §5): settlements, their tender lines, and
// the stay's four split aggregates.
require('./utils/paymentSettlementsMigration').migratePaymentSettlementsSchema(db);

// After the rebuild above (it drops the triggers): the v3.18 column names stay in step (rule 31 of
// specs/hosting/self-update-and-releases.md — an automatic rollback runs the previous code on this schema).
require('./utils/paymentLinksProviderMigration').syncLegacyQontoColumns(db);
require('./utils/paymentLinksProviderMigration').migrateLinkLifecycleColumns(db);

// payment_links has no foreign key (a rebuild of a table other code reads is not worth it): surface the
// paid links whose stay was deleted, which are money records without a stay. Nothing is deleted.
{
  const orphans = require('./utils/paidPaymentLinks').countOrphanPaidLinks(db);
  if (orphans > 0) console.warn(`[integrity] ${orphans} lien(s) de paiement payé(s) sans séjour (supprimé avant le garde-fou) : conservés tels quels`);
}

// Bilingual templates (specs/emails/email-language-fr-en.md): optional English subject/body. Additive +
// idempotent; must run BEFORE the seed so fresh installs insert the EN side too.
{
  const etCols = db.prepare('PRAGMA table_info(email_templates)').all().map((c) => c.name);
  if (!etCols.includes('subjectEn')) db.exec('ALTER TABLE email_templates ADD COLUMN subjectEn TEXT');
  if (!etCols.includes('bodyEn'))    db.exec('ALTER TABLE email_templates ADD COLUMN bodyEn TEXT');
  // Scheduling anchor for listPending (specs/payments/online-payments-qonto.md §3.8): 'start' = legacy
  // startDate+dayOffset; 'validUntil' = devis validity date (deposit reminder). Existing rows → 'start'.
  if (!etCols.includes('anchor'))    db.exec("ALTER TABLE email_templates ADD COLUMN anchor TEXT NOT NULL DEFAULT 'start'");
}

const { ensureDefaultEmailTemplates } = require('./utils/defaultEmailTemplatesSeed');
ensureDefaultEmailTemplates(db);
db.ensureDefaultEmailTemplates = ensureDefaultEmailTemplates;

// Content migration (specs/emails/email-language-fr-en.md §3 rule 6): backfill the shipped English subject/body
// onto the two default reminders for installs seeded before the bilingual feature — ONLY when the EN
// columns are still empty (operator EN edits + the French side are never touched). Idempotent.
{
  const { DEFAULT_TEMPLATES } = require('./utils/defaultEmailTemplatesRegistry');
  const upd = db.prepare(`
    UPDATE email_templates SET subjectEn = ?, bodyEn = ?, updatedAt = datetime('now')
     WHERE stableKey = ? AND (subjectEn IS NULL OR subjectEn = '') AND (bodyEn IS NULL OR bodyEn = '')
  `);
  for (const def of DEFAULT_TEMPLATES) {
    if (def.bodyEn) upd.run(def.subjectEn || '', def.bodyEn, def.stableKey);
  }
}

// Content migration (specs/emails/email-automation.md §3 rule 13): the shipped J-7 reminder gained
// the {{propertyWithArticle}} token, but the seed is insert-only, so installs seeded before
// the change still carry the old "séjour à {{propertyName}}" phrasing. Upgrade that exact
// phrase to the article-aware token. Idempotent (the LIKE guard skips already-migrated rows)
// and scoped to the shipped template; the plain "- Logement : {{propertyName}}" line is left
// untouched. If the operator rewrote the body without that phrase, this is a no-op.
db.prepare(`
  UPDATE email_templates
  SET subject   = REPLACE(subject, 'séjour à {{propertyName}}', 'séjour {{propertyWithArticle}}'),
      body      = REPLACE(body,    'séjour à {{propertyName}}', 'séjour {{propertyWithArticle}}'),
      updatedAt = datetime('now')
  WHERE stableKey = 'arrival_reminder_7d'
    AND (subject LIKE '%séjour à {{propertyName}}%' OR body LIKE '%séjour à {{propertyName}}%')
`).run();

// Content migration (specs/emails/email-automation.md §3 rule 14): the shipped J-7 reminder now
// signs with {{senderName}} (Settings → Envoi d'emails → "Nom expéditeur") instead of
// {{companyName}}. Upgrade the seeded signature on installs created before the change.
// Idempotent + scoped to the shipped template; operator templates keep {{companyName}}.
db.prepare(`
  UPDATE email_templates
  SET body      = REPLACE(body, '{{companyName}}', '{{senderName}}'),
      updatedAt = datetime('now')
  WHERE stableKey = 'arrival_reminder_7d'
    AND body LIKE '%{{companyName}}%'
`).run();

// Content migration (specs/emails/j1-linen-default-message.md §5): the J-1 reminder body was reworked
// (linen-by-default "beds made" line, "Option(s) réservée(s)" rename, filtered options list). The
// seed is insert-only, so replace the in-place body ONLY when it still equals the previously-shipped
// J-1 body (operator edits are preserved). Idempotent: after the update the body no longer matches.
{
  const PREVIOUS_J1_BODY = [
    'Bonjour {{clientFirstName}},',
    '',
    'C\'est avec grand plaisir que nous vous accueillons dès demain {{propertyWithArticle}} !',
    'Voici un dernier rappel avant votre arrivée.',
    '',
    'Votre séjour :',
    '- Logement : {{propertyName}}',
    '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
    '- Départ   : le {{endDate}} avant {{checkOutTime}}',
    '{{#if hasOptions}}- Options réservées : {{optionsList}}',
    '{{/if}}{{#if hasResources}}- Équipements réservés : {{resourcesList}}',
    '{{/if}}',
    '{{#if cautionNotReceived}}Pour finaliser votre arrivée, pensez à prévoir un chèque de caution de {{cautionAmount}} à nous remettre sur place.',
    '',
    '{{/if}}{{#if hasBedLinenOption}}{{else}}Le linge de lit n\'est pas inclus dans votre réservation : pensez à apporter le vôtre (draps, taies d\'oreiller). Vous pouvez aussi nous demander de l\'ajouter, avec plaisir.',
    '',
    '{{/if}}{{#if hasCleaningOption}}{{else}}Le ménage de fin de séjour n\'a pas été réservé : il reste à votre charge avant le départ. N\'hésitez pas si vous souhaitez l\'ajouter, nous nous en occupons volontiers.',
    '',
    '{{/if}}Nous restons à votre entière disposition d\'ici là — répondez simplement à cet email ou appelez-nous au {{companyPhone}}.',
    '',
    'Très belles vacances, et à demain !',
    '{{senderName}}',
  ].join('\n');
  const { ARRIVAL_REMINDER_1D_BODY } = require('./utils/defaultEmailTemplatesRegistry');
  db.prepare(`
    UPDATE email_templates
       SET body = ?, updatedAt = datetime('now')
     WHERE stableKey = 'arrival_reminder_1d' AND body = ?
  `).run(ARRIVAL_REMINDER_1D_BODY, PREVIOUS_J1_BODY);
}

// Content migration (specs/emails/j2-email-coffee-and-sas-complement.md §5): the J-1 body gained an unpaid-complement
// notice block. Same in-place upgrade discipline — replace only when the stored body still equals the
// previous (linen-rework) shipped body. Runs after the linen migration above, so a body still on the
// pre-linen version is first lifted to the linen version, then to this one on the next boot.
{
  const PRE_COMPLEMENT_J1_BODY = [
    'Bonjour {{clientFirstName}},',
    '',
    'C\'est avec grand plaisir que nous vous accueillons dès demain {{propertyWithArticle}} !',
    'Voici un dernier rappel avant votre arrivée.',
    '',
    'Votre séjour :',
    '- Logement : {{propertyName}}',
    '- Arrivée  : le {{startDate}} à partir de {{checkInTime}}',
    '- Départ   : le {{endDate}} avant {{checkOutTime}}',
    '{{#if hasReservedOptions}}- Option(s) réservée(s) : {{reservedOptionsList}}',
    '{{/if}}{{#if hasResources}}- Équipements réservés : {{resourcesList}}',
    '{{/if}}',
    '{{#if cautionNotReceived}}Pour finaliser votre arrivée, pensez à prévoir un chèque de caution de {{cautionAmount}} à nous remettre sur place.',
    '',
    '{{/if}}{{#if bedLinenProvidedByDefault}}Pour votre confort, les lits seront faits à votre arrivée.',
    '',
    '{{/if}}{{#if bedLinenBringYourOwn}}Le linge de lit n\'est pas inclus dans votre réservation : pensez à apporter le vôtre (draps, taies d\'oreiller). Vous pouvez aussi nous demander de l\'ajouter, avec plaisir.',
    '',
    '{{/if}}{{#if hasCleaningOption}}{{else}}Le ménage de fin de séjour n\'a pas été réservé : il reste à votre charge avant le départ. N\'hésitez pas si vous souhaitez l\'ajouter, nous nous en occupons volontiers.',
    '',
    '{{/if}}Nous restons à votre entière disposition d\'ici là — répondez simplement à cet email ou appelez-nous au {{companyPhone}}.',
    '',
    'Très belles vacances, et à demain !',
    '{{senderName}}',
  ].join('\n');
  const { ARRIVAL_REMINDER_1D_BODY } = require('./utils/defaultEmailTemplatesRegistry');
  db.prepare(`
    UPDATE email_templates
       SET body = ?, updatedAt = datetime('now')
     WHERE stableKey = 'arrival_reminder_1d' AND body = ?
  `).run(ARRIVAL_REMINDER_1D_BODY, PRE_COMPLEMENT_J1_BODY);
}

// Content migration (specs/emails/j1-arrival-reminder-email.md): the arrival reminder moved from J-1 to J-2
// and was fully rewritten (stay date instead of « demain », GPS line, nordic-bath gear/schedule block,
// cleaning matched by option NAME). Adrien explicitly asked to OVERWRITE the row even if it was
// personalised — so this is a one-shot FORCE-sync of name/subject/body (+ subjectEn/bodyEn) / dayOffset
// to the registry def (sendMode + enabled are preserved). Runs once per version tag, AFTER the exact-match
// chain above so it has the final say; guarded by the `migrations` table so a later operator edit is never
// clobbered again. specs/emails/j2-email-coffee-and-sas-complement.md — bumped to `_v2` to re-propagate the new
// coffee/capsule line + the now-synced English side to already-seeded rows.
// specs/payments/payment-schedule-and-cancellation.md §3.7 rule 37 — the acompte reminder changes SCHEDULING
// ANCHOR (devis validity → the reservation's own acompte deadline). The seed is insert-only, so an
// already-seeded row would keep firing off `validUntil` — NULL on a reservation, i.e. never again.
// One-shot force-sync of the contract + the copy; `enabled` is preserved.
{
  const migrationName = 'deposit_reminder_anchor_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runDepositReminderAnchorMigration } = require('./utils/migrateDepositReminderAnchor');
    const tx = db.transaction(() => {
      const { action } = runDepositReminderAnchorMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:deposit-reminder-anchor] ${action}`);
    });
    tx();
  }
}

// specs/payments/payment-schedule-and-cancellation.md rule 45 — the seeded dunning rows still carry
// `sendMode = 'auto'` and would keep mailing guests after deploy. Force them to `manual`; nothing else
// on the row is touched.
{
  const migrationName = 'payment_templates_manual_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runPaymentTemplatesToManualMigration } = require('./utils/migratePaymentTemplatesToManual');
    const tx = db.transaction(() => {
      const { action, changed } = runPaymentTemplatesToManualMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:payment-templates-manual] ${action} (${changed})`);
    });
    tx();
  }
}

// specs/emails/guest-email-texts-made-simple.md rule 43 (loop 2 r4, emails-e2) — the emails that leave only on an operator act show a fixed « Manuel »; a row switched to 'auto' before
// that lock is put back, so the stored mode says what the page shows.
{
  const migrationName = 'operator_act_templates_manual_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const tx = db.transaction(() => {
      // The three operator-act templates (guest-app gating §5: the plugin's key is never written in this file; the list has no import, so no boot cycle).
      const operatorActKeys = require('./utils/emailTemplateLocks').OPERATOR_ACT_TEMPLATE_KEYS;
      const { changes } = db.prepare(`UPDATE email_templates SET sendMode = 'manual', updatedAt = datetime('now') WHERE stableKey IN (${operatorActKeys.map(() => '?').join(', ')}) AND sendMode = 'auto'`).run(...operatorActKeys);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:operator-act-templates-manual] ${changes}`);
    });
    tx();
  }
}

// specs/hosting/self-update-and-releases.md rule 43 — a rollback to v3.18.0 must not list the installment request
// in its manual queue: the row leaves the `start` anchor that release reads.
{
  const migrationName = 'installment_template_anchor_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runInstallmentTemplateAnchorMigration } = require('./utils/migrateInstallmentTemplateAnchor');
    const tx = db.transaction(() => {
      const { action, changed } = runInstallmentTemplateAnchorMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:installment-template-anchor] ${action} (${changed})`);
    });
    tx();
  }
}

// specs/hosting/self-update-and-releases.md rule 43, reading of 2026-11-01 (audit R11 console N1) — the same for the
// « Dates plus disponibles » notice: a rollback to v3.19.0 must not offer it for every arriving stay.
{
  const migrationName = 'dates_unavailable_notice_anchor_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runDatesUnavailableNoticeAnchorMigration } = require('./utils/migrateDatesUnavailableNoticeAnchor');
    const tx = db.transaction(() => {
      const { action, changed } = runDatesUnavailableNoticeAnchorMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:dates-unavailable-notice-anchor] ${action} (${changed})`);
    });
    tx();
  }
}

// specs/site/site-meal-portions.md rule 11 — website devis stored while a per-person card option's
// quantity still meant SÉANCES. Any replay of those devis (PDF, payment link) now reads the quantity
// as portions and would charge less than the accepted quote; aligning it on `billedUnits` keeps the
// total exactly where it was.
{
  const migrationName = 'meal_portion_quantities_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runMealPortionQuantitiesMigration } = require('./utils/migrateMealPortionQuantities');
    const tx = db.transaction(() => {
      const { action, changed } = runMealPortionQuantitiesMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:meal-portion-quantities] ${action} (${changed})`);
    });
    tx();
  }
}

{
  const migrationName = 'arrival_reminder_j2_overwrite_v2';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runArrivalReminderJ2Migration } = require('./utils/migrateArrivalReminderJ2');
    const tx = db.transaction(() => {
      const { action } = runArrivalReminderJ2Migration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:arrival-reminder-j2] ${action}`);
    });
    tx();
  }
}

// specs/payments/quote-full-or-installments.md rules 12-13 — the money templates gain the bank-transfer block, the site quote its two choices; only
// a stored body still equal to the previous shipped copy is rewritten (the seed is insert-only).
{
  const migrationName = 'quote_transfer_blocks_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runTransferBlocksMigration } = require('./utils/migrateTransferBlocks');
    const tx = db.transaction(() => {
      const { action, updated } = runTransferBlocksMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:quote-transfer-blocks] ${action} (${updated.join(', ') || 'none'})`);
    });
    tx();
  }
}

// Content migration (specs/reservations/reservation-number-and-search.md §4): the J-7 and J-2 reminders now recall
// the reservation number in the stay recap. The seed is insert-only and the J-2 force-overwrite already
// ran (guarded), so reach already-seeded rows with a targeted, idempotent REPLACE — insert the gated
// `{{#if hasReservationNumber}}` line between the recap header and "- Logement". Idempotent (skipped once
// the token is present); a no-op when the operator rewrote the recap header (the anchor won't match).
require('./utils/reservationNumberRecapMigration').addReservationNumberToRecaps(db);

// Backfill reservation numbers (specs/reservations/reservation-number-and-search.md §5). Existing reservations
// predate the `reservationNumber` column, so give each one a number once — grouped by the month of
// its createdAt, sequential within the month. Guarded by the `migrations` table; idempotent anyway
// (only NULL/empty rows are filled). Devis are untouched.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'reservation_number_backfill_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { backfillReservationNumbers } = require('./utils/reservationNumber');
    const tx = db.transaction(() => {
      const assigned = backfillReservationNumbers(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:reservation-number-backfill] assigned ${assigned} number(s)`);
    });
    tx();
  }
}

// Drop the separators from reservation numbers (specs/reservations/reservation-number-and-search.md §3): the format
// changed from `AAAA-MM-###` to `AAAAMM###`. Reformat ONLY values still in the original hyphenated shape;
// operator-customised / non-conforming numbers are left as-is. Guarded once; collision-safe.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'reservation_number_drop_hyphens_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { dehyphenateReservationNumbers } = require('./utils/reservationNumber');
    const tx = db.transaction(() => {
      const reformatted = dehyphenateReservationNumbers(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:reservation-number-drop-hyphens] reformatted ${reformatted} number(s)`);
    });
    tx();
  }
}

// Repair the stays left without a number (specs/reservations/reservation-number-and-search.md rule 14): until rule 13,
// a cancellation could make the generator hand out a number already taken, and the failed creation left
// its row behind. Each one gets a number now and is listed in the boot log — a ghost cannot be told from
// a real stay by the data, so nothing is deleted. Guarded once; idempotent anyway.
// Rule 15 — the repair also stamps `numberRepairedAt`, which keeps the stay on the dashboard « À
// vérifier » card until the operator has looked at it: nobody reads the boot log.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const resCols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  if (!resCols.includes('numberRepairedAt')) db.exec('ALTER TABLE reservations ADD COLUMN numberRepairedAt TEXT');
  const migrationName = 'reservation_number_repair_numberless_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { repairNumberlessReservations } = require('./utils/reservationNumber');
    const tx = db.transaction(() => {
      const repaired = repairNumberlessReservations(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:reservation-number-repair] numbered ${repaired.length} reservation(s) left without a number`);
      for (const r of repaired) {
        console.log(`[migration:reservation-number-repair] reservation ${r.id} → ${r.reservationNumber} (property ${r.propertyId}, ${r.startDate} → ${r.endDate}) — check it is a real stay`);
      }
    });
    tx();
  }
}

// ---------- ARRIVAL / DEPARTURE SAS — specs/sas/arrival-departure-sas.md ----------
// Priced linen items shown in the SAS (operator-managed in Réglages → Blanchisserie). One table,
// two categories ('bed' bed-linen elements + 'towel' towels/variants).
db.exec(`
  CREATE TABLE IF NOT EXISTS linen_priced_items (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    label     TEXT NOT NULL,
    price     REAL NOT NULL DEFAULT 0,
    category  TEXT NOT NULL DEFAULT 'bed',
    sortOrder INTEGER NOT NULL DEFAULT 0
  );
`);

// ---------- SAS CUSTOM LINES KEEP THEIR QUANTITY ----------
// specs/sas/arrival-departure-sas.md rule 29 (2026-10-27 spec review): « Taie d'oreiller » × 2 was one
// custom row carrying the total only. Column + one-shot backfill, recorded in `migrations`.
require('./utils/sasCustomLineQuantityMigration').ensureCustomLineQuantity(db, { skipBackfill: process.env.SKIP_MIGRATIONS === 'true' });

// « Tarifs facturables » — repair amounts (operator-managed in Réglages). Generic priced list; rows with
// a `repairKey` are SAS-linked + protected. Seeded with the fire-extinguisher seal
// (specs/options/extinguisher-seal-and-repair-amounts.md).
db.exec(`
  CREATE TABLE IF NOT EXISTS repair_amounts (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    repairKey TEXT,
    label     TEXT NOT NULL,
    price     REAL NOT NULL DEFAULT 0,
    sortOrder INTEGER NOT NULL DEFAULT 0
  );
`);
// Extinguisher-condition tariffs (specs/options/extinguisher-seal-and-repair-amounts.md §3.2): the rows are the
// SAS plugin's, inserted when its « Contrôle de l'extincteur » is turned on, never by the core
// (specs/plugins/plugins-phase-p-productisation.md rule 16). Relabel the legacy seed in place.
db.prepare("UPDATE repair_amounts SET label = 'Plomb manquant' WHERE repairKey = 'extinguisher_seal' AND label = 'Plomb extincteur'").run();
// End-of-stay complement (departure SAS): a dedicated amount, separate from the arrival complement.
{
  const rcols = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  if (!rcols.includes('endOfStayComplementAmount')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementAmount REAL NOT NULL DEFAULT 0");
  if (!rcols.includes('endOfStayComplementPaid')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaid INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('endOfStayComplementPaidDate')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaidDate TEXT");
  if (!rcols.includes('endOfStayComplementDetail')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementDetail TEXT");
  // « Caisse interne » markers (specs/sas/cash-complement-and-endofstay-finance.md §3.2): when set, the
  // complement is settled (paid) and COUNTS in the financial tracking, but is EXCLUDED from the
  // accounting (compta) + the accounting export. Independent per complement.
  if (!rcols.includes('complementPaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN complementPaidCash INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('endOfStayComplementPaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaidCash INTEGER NOT NULL DEFAULT 0");
  // The stay itself collected at the door (specs/sas/collect-stay-payment-at-check-in.md §5) — a
  // last-minute booking arrives unpaid and pays the whole séjour at check-in. Two caisse-interne
  // flags, mirroring the complements (off the books, off the turnover), and two ownership markers
  // saying « the arrival SAS settled this bucket », which is what makes the gesture undoable on a
  // re-opened SAS without ever touching an acompte wired by bank transfer.
  if (!rcols.includes('depositPaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN depositPaidCash INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('balancePaidCash')) db.exec("ALTER TABLE reservations ADD COLUMN balancePaidCash INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('depositPaidAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN depositPaidAtArrival INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('balancePaidAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN balancePaidAtArrival INTEGER NOT NULL DEFAULT 0");
  // One payment at check-in (specs/payments/single-payment-at-check-in.md §5). The guest hands over ONE card
  // for the stay AND the arrival complement; the buckets stay separate — they carry different revenue
  // accounts and VAT rates — but the collection is recorded as a group, so the fiche and the
  // Comptabilité can show the one payment that actually happened. NULL on every existing row: a
  // reservation with no group reads exactly as it does today.
  if (!rcols.includes('arrivalPaymentGroup')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalPaymentGroup TEXT");
  // The complement's own « the arrival SAS settled this » marker, mirroring the two stay ones, so a
  // re-opened SAS may undo a settlement it made and never one made elsewhere.
  if (!rcols.includes('complementPaidAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN complementPaidAtArrival INTEGER NOT NULL DEFAULT 0");
  // specs/sas/arrival-payment-detail-and-adjustment.md §5 — what the guest ACTUALLY handed over, when it
  // differs from the sum of the buckets: a réduction granted on the accommodation at the door, or a
  // pourboire left on top. Modelled on the refund (an independent amount the readers subtract), NOT
  // on the price: no bucket and no quote is rewritten, so a settled schedule is never re-priced.
  // NULL on every existing row = rien d'ajusté. Only one of the two is ever non-zero.
  // specs/sas/recall-unpaid-arrival-complement-at-checkout.md rule 9bis — « c'est le SAS départ qui a
  // encaissé ce complément ». Miroir de `complementPaidAtArrival` : le SAS ne défait que ce qu'il a
  // fait lui-même. Sans ce marqueur, valider le récap de départ sans choisir de mode de règlement
  // effaçait un complément déjà encaissé À LA PORTE, dans le paiement unique de l'arrivée.
  if (!rcols.includes('endOfStayComplementPaidAtDeparture')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementPaidAtDeparture INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('arrivalPaymentReduction')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalPaymentReduction REAL");
  if (!rcols.includes('arrivalPaymentTip')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalPaymentTip REAL");
  // « En fin de séjour » on the arrival recap (specs/sas/defer-arrival-complement-to-checkout.md §3.2
  // rule 5): the arrival complement is not collected at check-in but at the door, together with the
  // end-of-stay complement — presented as ONE complement everywhere. Backfilled once, on creation,
  // for the stays the departure recall already treats as deferred (arrival SAS done, complement
  // still to collect). Display/collection only: no amount is moved or recomputed.
  if (!rcols.includes('complementDeferredToCheckout')) {
    db.exec("ALTER TABLE reservations ADD COLUMN complementDeferredToCheckout INTEGER NOT NULL DEFAULT 0");
    db.exec(`UPDATE reservations SET complementDeferredToCheckout = 1
             WHERE arrivalSasDoneAt IS NOT NULL
               AND COALESCE(complementAmount, 0) > 0
               AND COALESCE(complementPaid, 0) = 0`);
  }
  // Operator-set complement amounts (specs/sas/adjustable-complement-amounts.md §3.2/§3.3). NULL = the
  // engine (or the sum of the detail lines) decides, i.e. today's behaviour. A value freezes the
  // bucket at what was ANNOUNCED to the guest, even after collection — the whole point of the
  // feature: once the word is given, that is the money that changes hands.
  if (!rcols.includes('complementAmountOverride')) db.exec("ALTER TABLE reservations ADD COLUMN complementAmountOverride REAL");
  if (!rcols.includes('endOfStayComplementAmountOverride')) db.exec("ALTER TABLE reservations ADD COLUMN endOfStayComplementAmountOverride REAL");
  // Accounting ventilation of an ADJUSTED arrival complement (§3.6 rule 36): JSON
  // `{"accommodation":0,"options":19.54,"resources":55.86}`, TTC per poste, decided by the fiche at
  // save time. The export reads it verbatim instead of deriving it, so the credits sum to the
  // adjusted debit by construction. NULL → derived as before, i.e. nothing changes for every
  // reservation nobody adjusts.
  if (!rcols.includes('complementAllocation')) db.exec("ALTER TABLE reservations ADD COLUMN complementAllocation TEXT");
  // Extras as they stood when the STAY STARTED (specs/sas/mid-stay-extras-to-end-of-stay-complement.md
  // §3.1): JSON `{ "opt:9": 24, "res:3": 30, "custom:linge manquant": 18 }`. Whatever exceeds this
  // baseline was sold during the stay and is billed in the end-of-stay complement instead of the
  // (frozen) arrival buckets. NULL until the stay starts — existing rows are never requalified.
  if (!rcols.includes('arrivalExtrasBaseline')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalExtrasBaseline TEXT DEFAULT NULL");
  // « Notes en séjour » (specs/sas/mid-stay-notes.md §3.1): history of what was actually COLLECTED during
  // the stay — JSON array of `{ id, paidDate, paidCash, total, lines[] }`. A note exists only once
  // settled; a sale left for check-out simply stays in the end-of-stay remainder. NULL = no note yet.
  if (!rcols.includes('midStaySettledNotes')) db.exec("ALTER TABLE reservations ADD COLUMN midStaySettledNotes TEXT DEFAULT NULL");
  // Tourist-tax declaration marker (specs/tourist-tax/tourist-tax-declared-checkbox.md): set to the server time-stamp
  // when the operator ticks « Déclarée » on the extraction page, NULL = not yet declared.
  if (!rcols.includes('touristTaxDeclaredAt')) db.exec("ALTER TABLE reservations ADD COLUMN touristTaxDeclaredAt TEXT");
  // « Taxe de séjour manquante » accepted for this stay (specs/accounting/finance-data-checks.md rule 24): the server time-stamp of the
  // operator's acceptance, NULL = the check judges the stay. Reversible, per stay, read by no other rule.
  if (!rcols.includes('touristTaxMissingAcknowledgedAt')) db.exec("ALTER TABLE reservations ADD COLUMN touristTaxMissingAcknowledgedAt TEXT");
  // Tourist-tax freeze envelope (specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-14):
  // when the instalment carrying the tax is collected — or the line is ticked « Déclarée » — the
  // amount stops moving, and the base / divisor / €-per-adult-night that produced it are pinned
  // beside it. Without them a frozen stay shows a base recomputed under whatever rule is current,
  // which is what made a declared line impossible to reproduce in the commune's own form.
  if (!rcols.includes('touristTaxFrozenAt')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenAt TEXT');
  if (!rcols.includes('touristTaxFrozenBaseHt')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenBaseHt REAL');
  if (!rcols.includes('touristTaxFrozenOccupants')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenOccupants INTEGER');
  if (!rcols.includes('touristTaxFrozenUnitAmount')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxFrozenUnitAmount REAL');
  // SAS completion markers (specs/sas/arrival-departure-sas.md §3.0): set on commit so the planning
  // card disables the SAS button once done (no accidental re-run).
  if (!rcols.includes('arrivalSasDoneAt')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalSasDoneAt TEXT");
  if (!rcols.includes('departureSasDoneAt')) db.exec("ALTER TABLE reservations ADD COLUMN departureSasDoneAt TEXT");
  // Fire-extinguisher seal state captured in the SAS (specs/options/extinguisher-seal-and-repair-amounts.md):
  // 1 = present, 0 = missing, NULL = not recorded (présent assumed by default at departure).
  if (!rcols.includes('extinguisherSealOkAtArrival')) db.exec("ALTER TABLE reservations ADD COLUMN extinguisherSealOkAtArrival INTEGER");
  if (!rcols.includes('extinguisherSealOkAtDeparture')) db.exec("ALTER TABLE reservations ADD COLUMN extinguisherSealOkAtDeparture INTEGER");
  // Breakfast composition captured at check-in (specs/sas/sas-breakfast-and-handover-note.md): counts of
  // hot drinks to prepare each morning + a free note, surfaced on the planning breakfast card. The
  // breakfast hour reuses the existing reservations.breakfastTime column.
  if (!rcols.includes('breakfastCoffee')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastCoffee INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('breakfastTea')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastTea INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('breakfastChocolate')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastChocolate INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('breakfastNote')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastNote TEXT");
  // 2026-07-18 — milk drink + food counters (specs/sas/sas-breakfast-milk-and-food.md): a 4th hot-drink
  // count and the number of pastries / cereal bowls to put on the tray.
  if (!rcols.includes('breakfastMilk')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastMilk INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('breakfastPastries')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastPastries INTEGER NOT NULL DEFAULT 0");
  if (!rcols.includes('breakfastCereals')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastCereals INTEGER NOT NULL DEFAULT 0");
  // specs/sas/arrival-sas-rework.md rule 27 — set when the guest app (or the SAS) wrote the composition itself: the SAS defaults
  // (pastries = persons, bread = persons × ½) then no longer overwrite it. NULL on every row that predates the rework.
  if (!rcols.includes('breakfastComposedAt')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastComposedAt TEXT");
  // 2026-07-19 — bread in half-baguette steps + serving-time push guard (last notified day)
  // (specs/sas/sas-breakfast-bread-and-push.md rules 2 & 8).
  if (!rcols.includes('breakfastBread')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastBread REAL NOT NULL DEFAULT 0");
  if (!rcols.includes('breakfastNotifiedDate')) db.exec("ALTER TABLE reservations ADD COLUMN breakfastNotifiedDate TEXT");
  // Handover note authored at the end of the arrival SAS, shown read-only in the departure SAS and on
  // the departure planning card. Dedicated column — kept separate from reservations.notes.
  if (!rcols.includes('departureHandoverNote')) db.exec("ALTER TABLE reservations ADD COLUMN departureHandoverNote TEXT");
  // Per-event push-notification guards (specs/guest-app/pwa-push-notifications.md §3.3): the local date on which
  // the arrival (resp. departure) push was sent for this reservation, so it fires once.
  if (!rcols.includes('arrivalNotifiedAt')) db.exec("ALTER TABLE reservations ADD COLUMN arrivalNotifiedAt TEXT");
  if (!rcols.includes('departureNotifiedAt')) db.exec("ALTER TABLE reservations ADD COLUMN departureNotifiedAt TEXT");
  // specs/platforms/platform-commission-line.md — operator-entered platform commission (€, TTC). Drives the
  // « total séjour − commission = net perçu » block on the fiche. NULL/0 on direct bookings. Distinct
  // from the accounting commission, which is still derived from `clientGrossAmount` (gross − net).
  if (!rcols.includes('platformCommissionAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformCommissionAmount REAL');
  // specs/platforms/platform-per-echeance-commission.md — the platform commission on the ACOMPTE (€, TTC). The
  // existing `platformCommissionAmount` now means the SOLDE commission; this one books on the deposit
  // entry. NULL/0 on direct / no-acompte. Idempotent ADD COLUMN.
  if (!rcols.includes('acompteCommissionAmount')) db.exec('ALTER TABLE reservations ADD COLUMN acompteCommissionAmount REAL');
  // specs/platforms/platform-payment-entry.md — platform-payment block: `platformGrossAmount` (the brut the guest
  // paid, pins the total séjour) + `platformPayoutAmount` (the bank transfer received, reconciliation
  // only). Both NULL on direct / unused.
  if (!rcols.includes('platformGrossAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformGrossAmount REAL');
  if (!rcols.includes('platformPayoutAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformPayoutAmount REAL');
  // 2026-09-11 — specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 2-3: the tourist tax the
  // platform keeps out of its payout, as the PLATFORM computed it. NULL (the state of every existing
  // row, no backfill) means the brut was typed tax-excluded — the convention of
  // platform-brut-excludes-offered-tourist-tax.md, which must keep computing to the cent.
  if (!rcols.includes('platformTouristTaxAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformTouristTaxAmount REAL');
  // specs/platforms/platform-host-statement-and-commission-vat.md rule 1 — the options of the platform's statement (€): the fiche's
  // option lines follow it on save (rule 2). NULL: statement not typed (every row before it, no check on history).
  if (!rcols.includes('platformOptionsAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformOptionsAmount REAL');
  // specs/accounting/reconciliation-assisted-matching.md rules 23-31 — what a platform keeps on a stay's payout for a
  // reason other than its commission or the tourist tax. `platformPenaltyAmount` is the sum of the lines
  // (€), kept in step by platformPenaltiesModel, so every reader of the stay's money already has it.
  if (!rcols.includes('platformPenaltyAmount')) db.exec('ALTER TABLE reservations ADD COLUMN platformPenaltyAmount REAL NOT NULL DEFAULT 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS reservation_platform_penalties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      amountCents INTEGER NOT NULL CHECK (amountCents > 0),
      reason TEXT NOT NULL,
      penaltyDate TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'fiche',
      payoutAdjustedFrom REAL,
      payoutAdjustedTo REAL,
      commissionAdjustedFrom REAL,
      commissionAdjustedTo REAL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      createdBy INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_platform_penalties_res ON reservation_platform_penalties (reservationId);
  `);
  // specs/site/public-online-payment.md §5 — set when a paid online full-payment was converted onto dates that
  // had become unavailable (the devis never blocked them). Drives the admin notification + the conflict
  // chip; NULL on every normal booking. Idempotent ADD COLUMN.
  if (!rcols.includes('bookingConflictAt')) db.exec('ALTER TABLE reservations ADD COLUMN bookingConflictAt TEXT');
  // specs/site/public-online-payment.md §7 — unguessable capability token minted per public devis. Required
  // (constant-time compared) on the public /pay and /status routes so the sequential row id alone can't
  // be enumerated to read another booking's recap or mint its payment link. NULL on non-public rows.
  if (!rcols.includes('publicToken')) db.exec('ALTER TABLE reservations ADD COLUMN publicToken TEXT');
  // specs/site/site-traffic-analytics.md §5 — where a website request came from, captured by the plugin
  // and classified by the server. NULL on every row that predates it or is not a website request.
  if (!rcols.includes('attributionChannel')) db.exec('ALTER TABLE reservations ADD COLUMN attributionChannel TEXT');
  if (!rcols.includes('attributionLabel')) db.exec('ALTER TABLE reservations ADD COLUMN attributionLabel TEXT');
  if (!rcols.includes('attribution')) db.exec('ALTER TABLE reservations ADD COLUMN attribution TEXT');
  if (!rcols.includes('attributionAt')) db.exec('ALTER TABLE reservations ADD COLUMN attributionAt TEXT');
  // specs/site/public-request-abuse-and-grouping.md §5 — `publicUpdatedAfterSendAt`: the guest changed a
  // website request the operator had already sent (rule 14), cleared by the operator's next save;
  // `operatorSeenAt`: the first time the operator opened the devis, so the 30-day purge of untouched
  // requests (rule 10) never deletes one somebody read. NULL on every existing row: an old request
  // counts as unread only while nothing else (status, edit, e-mail, payment) says it was handled.
  if (!rcols.includes('publicUpdatedAfterSendAt')) db.exec('ALTER TABLE reservations ADD COLUMN publicUpdatedAfterSendAt TEXT');
  if (!rcols.includes('operatorSeenAt')) db.exec('ALTER TABLE reservations ADD COLUMN operatorSeenAt TEXT');
  // specs/platforms/platform-extra-guest-complement.md §5 — the persons the platform billed, and the part of the
  // extra-guest supplement collected on arrival (real price, kept when offered). Reservations whose
  // brut is already entered take their current composition as the paid base: their totals do not move.
  if (!rcols.includes('platformPaidGuests')) {
    db.exec('ALTER TABLE reservations ADD COLUMN platformPaidGuests INTEGER');
    db.prepare(`
      UPDATE reservations
         SET platformPaidGuests = COALESCE(adults, 1) + COALESCE(teens, 0) + COALESCE(children, 0)
       WHERE platformGrossAmount IS NOT NULL AND LOWER(COALESCE(platform, 'direct')) <> 'direct'
    `).run();
  }
  if (!rcols.includes('extraGuestComplementSurcharge')) db.exec('ALTER TABLE reservations ADD COLUMN extraGuestComplementSurcharge REAL NOT NULL DEFAULT 0');
  if (!rcols.includes('extraGuestComplementCount')) db.exec('ALTER TABLE reservations ADD COLUMN extraGuestComplementCount INTEGER NOT NULL DEFAULT 0');
  // specs/tourist-tax/platform-added-guests-tourist-tax.md §5 — the adults the platform billed and the tourist tax
  // of the guests added since. Reservations whose brut is already entered take their current adults as
  // the paid base: their added tax is 0 and their totals do not move.
  if (!rcols.includes('platformPaidAdults')) {
    db.exec('ALTER TABLE reservations ADD COLUMN platformPaidAdults INTEGER');
    db.prepare(`
      UPDATE reservations
         SET platformPaidAdults = COALESCE(adults, 1)
       WHERE platformGrossAmount IS NOT NULL AND LOWER(COALESCE(platform, 'direct')) <> 'direct'
    `).run();
  }
  if (!rcols.includes('touristTaxAddedGuestsAmount')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxAddedGuestsAmount REAL NOT NULL DEFAULT 0');
  if (!rcols.includes('touristTaxAddedGuestsDeclaredAt')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxAddedGuestsDeclaredAt TEXT');
  // Rule 19 — the occupants the paid tax is priced on: the current party, so nothing moves. A stay that
  // already moved under v3.21.0 keeps the persons that release compared with, or its stored tax would.
  if (!rcols.includes('platformPaidOccupants')) {
    db.exec('ALTER TABLE reservations ADD COLUMN platformPaidOccupants INTEGER');
    db.prepare(`
      UPDATE reservations
         SET platformPaidOccupants = CASE
           WHEN platformPaidGuests IS NOT NULL
            AND (COALESCE(touristTaxAddedGuestsAmount, 0) > 0 OR COALESCE(platformPaidAdults, adults) <> adults)
           THEN platformPaidGuests
           ELSE COALESCE(adults, 1) + COALESCE(teens, 0) + COALESCE(children, 0)
         END
       WHERE platformGrossAmount IS NOT NULL AND LOWER(COALESCE(platform, 'direct')) <> 'direct'
    `).run();
  }
  // Rule 21 — the adults the stored amount is for. NULL is a row no release has priced since.
  if (!rcols.includes('touristTaxAddedGuestsAdults')) {
    db.exec('ALTER TABLE reservations ADD COLUMN touristTaxAddedGuestsAdults INTEGER');
    db.prepare(`
      UPDATE reservations
         SET touristTaxAddedGuestsAdults = MAX(0, COALESCE(adults, 1) - COALESCE(platformPaidAdults, adults, 1))
       WHERE COALESCE(touristTaxAddedGuestsAmount, 0) > 0
    `).run();
  }
  // Rule 20 — what the declared row held of the addition, written at the tick. NULL: ticked before this
  // column, the date test still decides.
  if (!rcols.includes('touristTaxDeclaredWithAddedAmount')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxDeclaredWithAddedAmount REAL');
  // specs/tourist-tax/tourist-tax-declared-checkbox.md rule 11 (D-L2-8) — the row the tick told the commune (JSON: persons, nights, rate, amount, and the
  // gross tax of the stay at that moment), so a tax that changes afterwards never reads as declared. NULL: ticked before, read as it always was.
  if (!rcols.includes('touristTaxDeclaredRow')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxDeclaredRow TEXT');
  // specs/tourist-tax/per-platform-tourist-tax-three-way.md rule 6 (D-L2-9) — the tourist-tax mode a platform stay's tax was collected under
  // ('owner' | 'platform' | 'platform_reversed'), frozen the moment its solde or complement is marked paid, or its tax is frozen or declared: a platform's
  // mode changed in Réglages applies to the stays not yet paid only. Stamped by the trigger below on every path; the backfill gives the stays already
  // paid the platform's mode of today, so nothing declared today moves. A direct stay has none (its tax is always ours).
  if (!rcols.includes('touristTaxModeSnapshot')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxModeSnapshot TEXT');
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (D-L2-3, round 3 pass 3) — the party a platform stay's solde was paid for (adults, occupants),
  // stamped by the trigger below the moment the solde is marked paid. A platform that remits the tax itself and sold the stay WITHOUT a brut has no
  // `platformPaidAdults`; this is the sold party the guests added afterwards are compared with. A brut-less save never wipes it.
  if (!rcols.includes('touristTaxSoldAdults')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxSoldAdults INTEGER');
  if (!rcols.includes('touristTaxSoldOccupants')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxSoldOccupants INTEGER');
  // specs/tourist-tax/platform-added-guests-tourist-tax.md rule 34 (round 4 second pass, tourist-tax-e8) — the tax of the party the platform SOLD, frozen on the base
  // it was sold on (JSON `{ total, adults, occupants, brut }`), refreshed by every save that still holds the sold party and read once the party moved.
  if (!rcols.includes('touristTaxSoldParty')) db.exec('ALTER TABLE reservations ADD COLUMN touristTaxSoldParty TEXT');
  // specs/payments/quote-full-or-installments.md rule 8 — the payment offer last printed or sent on a devis (JSON), so a re-priced devis is told apart from the one the guest holds.
  if (!rcols.includes('quoteOfferSnapshot')) db.exec('ALTER TABLE reservations ADD COLUMN quoteOfferSnapshot TEXT');
  require('./utils/touristTaxModeSnapshot').runModeSnapshotMigration(db);
  // Rule 22 — stamped in the statement that flips complementPaid, whatever the payment path.
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS reservations_clear_added_guests_declared
    AFTER UPDATE OF complementPaid ON reservations
    WHEN COALESCE(NEW.complementPaid, 0) = 0 AND OLD.complementPaid = 1
    BEGIN UPDATE reservations SET touristTaxAddedGuestsDeclaredAt = NULL WHERE id = NEW.id; END;
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_attribution_channel ON reservations(attributionChannel)');
}
// PWA Web Push (specs/guest-app/pwa-push-notifications.md §5): per-(user,device) subscriptions + per-user prefs.
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS user_push_prefs (
    userId INTEGER PRIMARY KEY,
    newReservation INTEGER NOT NULL DEFAULT 1,
    arrivals INTEGER NOT NULL DEFAULT 1,
    departures INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );
`);
// Breakfast serving-time push preference (specs/sas/sas-breakfast-bread-and-push.md rule 6). Default ON,
// like the other channels.
{
  const pcols = db.prepare('PRAGMA table_info(user_push_prefs)').all().map((c) => c.name);
  if (!pcols.includes('breakfast')) db.exec('ALTER TABLE user_push_prefs ADD COLUMN breakfast INTEGER NOT NULL DEFAULT 1');
}
// Domain gate/access code shown on the arrival SAS (global — one code for the whole domain).
{
  const scols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  if (!scols.includes('portalCode')) db.exec("ALTER TABLE app_settings ADD COLUMN portalCode TEXT DEFAULT ''");
  // Météo-France Vigilance API key (specs/guest-app/checkin-weather-alerts.md §5). Operator-configured secret,
  // AES-256-GCM encrypted at rest (settingsModel.ENCRYPTED_COLUMNS). Empty → the weather-alert feature
  // is inert (no page, no error).
  if (!scols.includes('meteoFranceApiKeyEncrypted')) db.exec("ALTER TABLE app_settings ADD COLUMN meteoFranceApiKeyEncrypted TEXT DEFAULT ''");
}

// Neat cancellation-insurance integration (specs/plugins/neat-cancellation-insurance-subscription.md §5).
// Connection + contract choice + field mapping live in app_settings; the secret is AES-256-GCM
// encrypted at rest (settingsModel.ENCRYPTED_COLUMNS). Empty credentials → the feature is inert.
{
  const scols = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  const addNeat = (col, sql) => { if (!scols.includes(col)) db.exec(sql); };
  addNeat('neatEnvironment', "ALTER TABLE app_settings ADD COLUMN neatEnvironment TEXT NOT NULL DEFAULT 'staging'");
  addNeat('neatClientId', "ALTER TABLE app_settings ADD COLUMN neatClientId TEXT DEFAULT ''");
  addNeat('neatClientSecretEncrypted', "ALTER TABLE app_settings ADD COLUMN neatClientSecretEncrypted TEXT DEFAULT ''");
  addNeat('neatSalesChannelId', "ALTER TABLE app_settings ADD COLUMN neatSalesChannelId TEXT DEFAULT ''");
  addNeat('neatSalesChannelLabel', "ALTER TABLE app_settings ADD COLUMN neatSalesChannelLabel TEXT DEFAULT ''");
  addNeat('neatContractId', "ALTER TABLE app_settings ADD COLUMN neatContractId TEXT DEFAULT ''");
  addNeat('neatContractLabel', "ALTER TABLE app_settings ADD COLUMN neatContractLabel TEXT DEFAULT ''");
  addNeat('neatPaymentMethodId', "ALTER TABLE app_settings ADD COLUMN neatPaymentMethodId TEXT DEFAULT ''");
  addNeat('neatPaymentMethodKind', "ALTER TABLE app_settings ADD COLUMN neatPaymentMethodKind TEXT DEFAULT ''");
  addNeat('neatPaymentMethodLabel', "ALTER TABLE app_settings ADD COLUMN neatPaymentMethodLabel TEXT DEFAULT ''");
  addNeat('neatFieldMappingJson', "ALTER TABLE app_settings ADD COLUMN neatFieldMappingJson TEXT DEFAULT ''");
  // Flattened serviceFields of the chosen contract, cached at selection time so the worker and the
  // pricing path build payloads without a discovery round-trip.
  addNeat('neatContractFieldsJson', "ALTER TABLE app_settings ADD COLUMN neatContractFieldsJson TEXT DEFAULT ''");
  // Guest price = ceil(premium × (1 + neatMarginPercent/100)) — NULL/'' = Neat pricing inactive
  // (rule 13); the static Options tariff then applies as before.
  addNeat('neatMarginPercent', 'ALTER TABLE app_settings ADD COLUMN neatMarginPercent REAL DEFAULT NULL');
}
// « Souscriptions Neat » push preference (rule 11). Default ON, like the other channels.
{
  const pcols = db.prepare('PRAGMA table_info(user_push_prefs)').all().map((c) => c.name);
  if (!pcols.includes('neat')) db.exec('ALTER TABLE user_push_prefs ADD COLUMN neat INTEGER NOT NULL DEFAULT 1');
}
// The push channels of the plugins (specs/platforms/platform-settings-relay-and-review.md rule 8): their toggles
// live in a table of their own; the `neat` column above is only read once, by the migration.
{
  const { applyPushChannelPrefsSchema, runPushChannelPrefsMigration } = require('./utils/pushChannelPrefsMigration');
  applyPushChannelPrefsSchema(db);
  if (process.env.SKIP_MIGRATIONS !== 'true') runPushChannelPrefsMigration(db);
}
// The two Neat tables are the `neat` plugin's (specs/plugins/plugins-phase-3b-neat.md rule 11): its migration
// `tables_v1` creates them, and keeps an existing database's rows.

// specs/platforms/lodgify-decommission.md §5 — Booking.com feed echo filter and Lodgify takeover:
//   - ical_export_ranges      the ranges each property's export last published (snapshot);
//   - ical_export_tombstones  ranges that left the export, covering Booking's echo for 72 h;
//   - ical_superseded_events  a retired source's UIDs taken over by a native feed, so that source
//                             never re-imports them while it is still active.
db.exec(`
  CREATE TABLE IF NOT EXISTS ical_export_ranges (
      propertyId INTEGER NOT NULL,
      startDate TEXT NOT NULL,
      endDate TEXT NOT NULL,
      PRIMARY KEY (propertyId, startDate, endDate)
    );

  CREATE TABLE IF NOT EXISTS ical_export_tombstones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      propertyId INTEGER NOT NULL,
      startDate TEXT NOT NULL,
      endDate TEXT NOT NULL,
      removedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

  CREATE INDEX IF NOT EXISTS idx_ical_export_tombstones_property ON ical_export_tombstones(propertyId, removedAt);

  CREATE TABLE IF NOT EXISTS ical_superseded_events (
      sourceId INTEGER NOT NULL,
      eventUid TEXT NOT NULL,
      reservationId INTEGER NOT NULL,
      supersededBySourceId INTEGER NOT NULL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (sourceId, eventUid)
    );
`);

// specs/platforms/lodgify-decommission.md §3 rule 14 — the iCal source that owned an exported range, so a
// Booking source never mistakes its own re-booked stay for an echo of its own tombstone. NULL (every
// row written before this) covers every source, as before.
for (const table of ['ical_export_ranges', 'ical_export_tombstones']) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes('sourceIcalSourceId')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN sourceIcalSourceId INTEGER`);
  }
}

// Data repair (specs/linen/sas-bath-linen-ghost-line.md §3 rule 3): erase the billing lines the removed
// « linge de toilette réglé en fin de séjour » flow left in the end-of-stay complement. Naturally
// idempotent (a filter — once dropped, nothing matches), so it needs no `migrations` guard and keeps
// covering any row restored from an old backup.
{
  const { repairBathLinenGhosts } = require('./utils/complementDataRepairs');
  const repaired = repairBathLinenGhosts(db);
  if (repaired.length > 0) {
    console.log(`[migration:bath-linen-ghost] dropped the ghost line on reservation(s) ${repaired.join(', ')}`);
  }
}

// Data repair (specs/sas/frozen-complement-trusts-client.md §3 rule 3): a collected arrival complement
// that absorbed a later mid-stay sale is reduced by the part the end-of-stay complement already bills.
// ONE-SHOT — guarded by the `migrations` table: the correction subtracts, so re-running it would keep
// eating into the amount. The write-path fix (reservationsController.update) is what prevents new ones.
{
  const migrationName = 'frozen_complement_midstay_repair_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { repairFrozenComplements } = require('./utils/complementDataRepairs');
    const repaired = repairFrozenComplements(db);
    db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
    if (repaired.length > 0) {
      console.log(`[migration:frozen-complement] corrected the collected complement on reservation(s) ${repaired.join(', ')}`);
    }
  }
}

// Data repair (specs/sas/arrival-moment-is-the-check-in.md rule 3, amended by pricing-components rules 102 and 103 b): drop the arrival-extras
// baselines of stays the stay clock has not started, where nobody has checked in and nothing has been collected yet. Those stays are still
// pre-arrival, so an extra added to them belongs to the arrival complement — with a stale baseline in place it was billed at check-out
// instead, and listed twice. A clock-started stay keeps the baseline rule 102 laid, and a baseline that carved a line out to the departure
// stays. Naturally idempotent (a filter), and money-safe by construction: a stay that collected any complement is excluded.
{
  const { clearPreArrivalBaselines } = require('./utils/complementDataRepairs');
  const cleared = clearPreArrivalBaselines(db);
  if (cleared.length > 0) {
    console.log(`[migration:arrival-baseline] cleared ${cleared.length} baseline(s) pinned before any check-in`);
  }
}

// Data repair (specs/accounting/legacy-net-solde-schedule-repair.md): reservations from the « solde = net » era
// stored the échéance NET of the platform commission while also carrying that commission, so every
// reader that nets it out deducted it twice — the fiche read « encaissé 812 € » where the bank and
// the journal both said 903 €. Each bucket gets its own commission added back, which makes the
// schedule sum to `finalPrice + taxe` again; the accounting export's gross-up branch then stops
// firing on those rows and produces exactly the same journal as before.
// ONE-SHOT — guarded by the `migrations` table: the correction adds, and the shape it keys on is a
// fingerprint, not an invariant. The write path has stored gross échéances since
// specs/platforms/platform-per-echeance-commission.md, so no new row can take this shape.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'legacy_net_solde_schedule_repair_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runLegacyNetSoldeRepair } = require('./utils/legacyNetSoldeRepair');
    const tx = db.transaction(() => {
      const { ids, skipped } = runLegacyNetSoldeRepair(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return { ids, skipped };
    });
    const { ids, skipped } = tx();
    if (ids.length > 0) {
      console.log(`[migration:legacy-net-solde] regrossed the schedule of reservation(s) ${ids.join(', ')}`);
    }
    if (skipped.length > 0) {
      console.log(`[migration:legacy-net-solde] left reservation(s) ${skipped.join(', ')} untouched (commission with no bucket to ride on)`);
    }
  }
}

// ONE-SHOT — specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 13. Pins the tourist tax of
// every stay whose tax is already collected or already declared, together with the base and divisor
// that produced it, before the new base rules start applying. Bookings still to be collected are
// deliberately left live so the guest is charged what the commune's form computes.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'tourist_tax_freeze_backfill_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runTouristTaxFreezeBackfill } = require('./utils/touristTaxFreezeBackfill');
    const tx = db.transaction(() => {
      const result = runTouristTaxFreezeBackfill(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return result;
    });
    const { frozen, leftLive } = tx();
    console.log(`[migration:tourist-tax-freeze] froze ${frozen.length} collected/declared reservation(s); left ${leftLive.length} still-collectable one(s) live`);
  }
}

// specs/emails/guest-email-sequence.md §5 — the send ledger of the guest email sequence, and the data its
// emails read. The ledger is NOT email_log: email_log is purged 3 days after arrival, the ledger never
// is, and its UNIQUE dedupKey is what makes a second send impossible (rules 11-12).
require('./utils/guestEmailSequenceSchema').applyGuestEmailSequenceSchema(db);
// One-shot: rewrite the confirmation / J-7 / J-2 bodies (Adrien validated the new copy and asked to
// overwrite), then seed the ledger from every sequence email already sent so none leaves twice.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'guest_email_sequence_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runGuestEmailSequenceMigration } = require('./utils/migrateGuestEmailSequence');
    const tx = db.transaction(() => {
      const result = runGuestEmailSequenceMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return result;
    });
    const { templatesSynced, ledgerBackfilled } = tx();
    console.log(`[migration:guest-email-sequence] ${templatesSynced} template(s) rewritten, ${ledgerBackfilled} past send(s) copied to the ledger`);
  }
}

// Idempotent (loop R2, RR2-18): a stored J-7 reminder never calls the bath session « offerte » (guest-email-sequence rule 38).
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const rewritten = require('./utils/migrateJ7BathLine').runJ7BathLineMigration(db);
  if (rewritten) console.log('[migration:j7-bath-line] the J-7 reminder no longer says « offerte »');
}

// One-shot (specs/sas/arrival-sas-rework.md rule 18): the stored J-7 that still carries the long stay-app paragraph gets the three short lines in its place.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'j7_stay_app_line_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runJ7StayAppLineMigration } = require('./utils/migrateJ7StayAppLine');
    const rewritten = db.transaction(() => {
      const count = runJ7StayAppLineMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:j7-stay-app-line] ${rewritten} template(s) rewritten`);
  }
}

// One-shot (specs/guest-app/guest-app-arrival-time.md rule 29): a stored J-2 holding the former « répondez à ce mail » sentence exactly gets the app's block in its place.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'j2_arrival_time_line_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runJ2ArrivalTimeLineMigration } = require('./utils/migrateJ2ArrivalTimeLine');
    const rewritten = db.transaction(() => {
      const count = runJ2ArrivalTimeLineMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:j2-arrival-time-line] ${rewritten} template(s) rewritten`);
  }
}

// One-shot (specs/guest-app/guest-app-arrival-time.md rule 29bis): a J-2 rewritten by hand keeps its own hour sentence for a stay without the app.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'j2_custom_arrival_time_line_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runJ2CustomArrivalTimeLineMigration } = require('./utils/migrateJ2CustomArrivalTimeLine');
    const rewritten = db.transaction(() => {
      const count = runJ2CustomArrivalTimeLineMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:j2-custom-arrival-time-line] ${rewritten} template(s) rewritten`);
  }
}

// One-shot (specs/guest-app/guest-app-come-to-estate.md rule 16): a stored J-2 gets the route line under its address. Marked, so a block the operator deletes later is not put back.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'j2_route_line_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runJ2RouteLineMigration } = require('./utils/migrateJ2RouteLine');
    const rewritten = db.transaction(() => {
      const count = runJ2RouteLineMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:j2-route-line] ${rewritten} template(s) rewritten`);
  }
}

// One-shot (specs/settings/settings-input-guards.md rule 41): the Instagram URL becomes the first social link.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const { migrateSocialLinks } = require('./utils/socialLinksMigration');
  const { action } = migrateSocialLinks(db);
  if (action === 'copied') console.log('[migration:social-links] Instagram URL copied to the social links');
}

// One-shot (2026-10-27 spec review): a name holding its own article takes it, confirmed — properties
// created from the property page were stored « au » (specs/emails/guest-email-texts-made-simple.md rule 30).
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'property_own_article_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { repairPropertyOwnArticles } = require('./utils/propertyOwnArticleRepair');
    const repaired = db.transaction(() => {
      const n = repairPropertyOwnArticles(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return n;
    })();
    if (repaired) console.log(`[migration:property-own-article] ${repaired} property article(s) corrected`);
  }
}

// ---------- SETTINGS RATIONALIZATION ----------
// Derived email identity, per-template automatic sending, dropped settings
// (specs/settings/settings-rationalization.md §5). Idempotent.
{
  const { runSettingsRationalizationMigration } = require('./utils/settingsRationalizationMigration');
  const { identityNormalised, templatesSetToManual, dropped } = runSettingsRationalizationMigration(db);
  if (identityNormalised) console.log('[migration:settings-rationalization] email identity now derived from Établissement');
  if (templatesSetToManual) console.log(`[migration:settings-rationalization] ${templatesSetToManual} email template(s) set back to « manual »`);
  if (dropped.length) console.log(`[migration:settings-rationalization] dropped ${dropped.join(', ')}`);
}

// ---------- « OBJETS OUBLIÉS » REMOVED (specs/emails/guest-email-sequence.md rule 33, 2026-09-28) ----------
// One-shot: the stored templates lose their `{{lostItemsParagraph}}` line (operator edits kept).
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'remove_lost_items_token_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runStripLostItemsTokenMigration } = require('./utils/removeLostItemsMigration');
    const updated = db.transaction(() => {
      const count = runStripLostItemsTokenMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:remove-lost-items] ${updated} template field(s) no longer quote the lost items`);
  }
}
// Idempotent: `reservations.lostItems` was empty on every production row when it was dropped.
try {
  if (require('./utils/removeLostItemsMigration').dropLostItemsColumn(db)) {
    console.log('[migration:remove-lost-items] dropped reservations.lostItems');
  }
} catch (err) {
  // A column left behind is inert (nothing reads it any more): never block the boot on it.
  console.warn('[migration:remove-lost-items] reservations.lostItems not dropped:', err.message);
}

// ---------- CGV (specs/reservations/terms-acceptance-record.md §5) ----------
// The draft the operator edits, the published versions (insert-only: a version is never edited nor
// deleted — it is what a guest accepted), and the acceptances recorded on public booking requests.
// specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — one document per activity: a database from before it holds the
// single-document tables, rebuilt here with every row kept as the `lodging` activity.
{
  const termsPerActivity = require('./utils/termsPerActivityMigration');
  if (termsPerActivity.migrateTermsPerActivity(db)) console.log('[migration:terms-per-activity] CGV tables rebuilt, existing rows kept as the lodging activity');
  // Not in schema.sql: on an older database the baseline runs before the rebuild adds these columns.
  db.exec('CREATE INDEX IF NOT EXISTS idx_terms_acceptances_subject ON terms_acceptances (activity, subjectType, subjectRef)');
}
tryAddAppSettingsCol('requireTermsAcceptance', 'ALTER TABLE app_settings ADD COLUMN requireTermsAcceptance INTEGER NOT NULL DEFAULT 1');
tryAddAppSettingsCol('lastSeenPluginVersion', "ALTER TABLE app_settings ADD COLUMN lastSeenPluginVersion TEXT DEFAULT ''");
// One-shot: the confirmation email links to the CGV the guest accepted (rules 26-27).
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'terms_cgv_url_confirmation_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runConfirmationCgvLinkMigration } = require('./utils/migrateConfirmationCgvLink');
    const tx = db.transaction(() => {
      const updated = runConfirmationCgvLinkMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return updated;
    });
    const updated = tx();
    console.log(`[migration:terms-cgv-url] ${updated} confirmation template field(s) now link to the accepted CGV`);
  }
}

// ---------- CGV LINK UNDER ITS CONDITION — specs/emails/guest-email-texts-made-simple.md rule 36 ----------
{
  const migrationName = 'cgv_link_condition_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runCgvLinkConditionMigration } = require('./utils/migrateCgvLinkCondition');
    const updated = db.transaction(() => {
      const n = runCgvLinkConditionMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      return n;
    })();
    console.log(`[migration:cgv-link-condition] ${updated} template field(s) leave the CGV sentence out while there is no link`);
  }
}

// ---------- PLUGINS — specs/plugins/plugins-phase-0-foundation.md §5 ----------
{
  const { ensurePluginsTable, seedBuiltinPlugins, ensurePluginSettingsTable, ensureProvisioningTables, copyAppSettingsToPlugins, resyncAfterRollback } = require('./utils/pluginsSchema');
  ensurePluginsTable(db);
  ensurePluginSettingsTable(db);
  ensureProvisioningTables(db);
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    seedBuiltinPlugins(db);
    // specs/plugins/plugins-phase-1-sdk.md §5 — the moved plugins read their settings from plugin_settings.
    copyAppSettingsToPlugins(db);
    resyncAfterRollback(db);
  }
}

// ---------- PRODUCTISATION — specs/plugins/plugins-phase-p-productisation.md §3.E ----------
// After the plugins: the migration reads whether the SAS plugin is active. On an existing database it
// writes, once, the wording the code held before phase P; a new database starts neutral.
{
  const { applyProductisationSchema, runProductisationMigration } = require('./utils/productisationMigration');
  applyProductisationSchema(db);
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const result = runProductisationMigration(db);
    if (result.action === 'migrated') {
      console.log(`[migration:productisation_v1] ${result.texts} text(s), ${result.mentions} mention(s), ${result.resources} resource sentence(s) kept`);
    }
  }
  // `direct` and every platform counted as a direct sale (rule 19).
  db.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'direct'").run();
  require('./utils/platformNameFormat').refreshDirectChannels(db);
}

// ---------- CHORE-FREE CHANNELS — specs/platforms/airbnb-no-checkout-chores.md rule 8 ----------
{
  const { applyChoreFreeChannelsSchema, runChoreFreeChannelsMigration } = require('./utils/choreFreeChannelsMigration');
  applyChoreFreeChannelsSchema(db);
  if (process.env.SKIP_MIGRATIONS !== 'true') runChoreFreeChannelsMigration(db);
  require('./utils/platformNameFormat').refreshChoreFreeChannels(db);
}

// ---------- GUEST-CONTACT CHANNELS — specs/platforms/platform-settings-relay-and-review.md rules 1-6 ----------
{
  const { applyPlatformGuestContactSchema, runPlatformGuestContactMigration } = require('./utils/platformGuestContactMigration');
  applyPlatformGuestContactSchema(db);
  if (process.env.SKIP_MIGRATIONS !== 'true') runPlatformGuestContactMigration(db);
  require('./utils/platformNameFormat').refreshGuestContactChannels(db);
}

// ---------- TRANSLATION CATALOGUE ----------
// specs/site/translation-catalogue.md §5. Two tables rather than a column per language, so a third
// language is data and never a migration (rule 17). `translation_values` cascades: a retired entry
// never leaves orphaned translations behind.
db.exec(`
  CREATE TABLE IF NOT EXISTS translation_entries (
    entryKey   TEXT PRIMARY KEY,
    kind       TEXT NOT NULL,
    sourceId   INTEGER,
    sourceText TEXT NOT NULL,
    seenAt     TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS translation_values (
    entryKey     TEXT NOT NULL,
    lang         TEXT NOT NULL,
    text         TEXT NOT NULL,
    sourceAtTime TEXT NOT NULL,
    PRIMARY KEY (entryKey, lang),
    FOREIGN KEY (entryKey) REFERENCES translation_entries(entryKey) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_translation_values_lang ON translation_values(lang);
`);

// One-shot: move `options.titleEn` / `resources.nameEn` into the catalogue and drop them. The whole
// thing runs in ONE transaction, deliberately — the migration verifies that every legacy value can be
// read back before it drops anything, and a throw there rolls the drop back and leaves the columns in
// place for the next boot to retry.
{
  const migrationName = 'translation_catalogue_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runTranslationCatalogueMigration } = require('./utils/translationCatalogueMigration');
    db.transaction(() => {
      runTranslationCatalogueMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
    })();
  }
}

// Rule 1 — the catalogue reconciles itself with the sources on every boot. Idempotent, and cheap: it
// is one pass over ~60 short labels. The export and the summary refresh again before they answer, so
// the file the operator downloads is current even for an option created minutes ago.
try {
  const { collectSources, isCoreKey } = require('./utils/translationCollector');
  const { applyDefaultTranslations } = require('./utils/translationCatalogueMigration');
  const catalogue = require('./models/translationsModel').create(db);
  // Plugins are not registered yet at this point: what they declared is theirs to refresh, never to remove here.
  catalogue.collect(collectSources(db), { keep: (entryKey) => !isCoreKey(entryKey) });
  applyDefaultTranslations(catalogue);
} catch (err) {
  // A catalogue that could not be refreshed must not stop the server: every label still has its
  // French, which is what a missing translation falls back to anyway (rule 14).
  console.warn('[translations] collecte au démarrage impossible :', err.message);
}

// ---------- BOOKING PACE (specs/pricing/booking-pace.md §5) ----------
// A stay deleted by an approved iCal cancellation keeps counting « on the books » on the dates it was:
// icalCancellationModel.approve writes it here, in the same transaction as the DELETE. The booking date
// of a reservation is its `createdAt`, hence the index. Additive, starts empty.
db.exec(`
  CREATE TABLE IF NOT EXISTS booking_pace_cancellations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL,
    propertyId INTEGER,
    startDate TEXT NOT NULL,
    endDate TEXT NOT NULL,
    totalSejour REAL NOT NULL DEFAULT 0,
    reservationCreatedAt TEXT,
    cancelledAt TEXT NOT NULL DEFAULT (datetime('now')),
    createdAt TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_booking_pace_cancellations_property ON booking_pace_cancellations(propertyId)');
db.exec('CREATE INDEX IF NOT EXISTS idx_reservations_createdAt ON reservations(createdAt)');

// ---------- BREAKFAST FALLBACK « PRÉPARÉ » MARKS (specs/options/breakfast-option-planning-card.md) ----------
// A breakfast served without chosen mornings (site/API booking, property default) shows a card every
// morning but has no stored occurrence to carry its « préparé » flag: the flag lives here, one row per
// reservation and morning. Additive, starts empty.
db.exec(`
  CREATE TABLE IF NOT EXISTS breakfast_fallback_done (
    reservationId INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (reservationId, date)
  )
`);

// ---------- ACCOUNT SECURITY (specs/hosting/hosting-h2-account-security.md §5) ----------
// Reset links, second step, backup codes, account history, support access and its log, and the
// disabled « Support GuestFlow » user. Additive, idempotent.
require('./utils/accountSecuritySchema').applyAccountSecuritySchema(db);
require('./utils/pushSubscriptionsCleanup').pruneIneligiblePushSubscriptions(db);

// ---------- iCal PLACEHOLDER CLIENTS (specs/platforms/ical-import-hardening.md rule 1) ----------
// Before 2026-10-18 every iCal stay without a guest name shared one placeholder client per feed, so a
// guest written onto one fiche landed on all of them. Gives each such stay its own placeholder; never
// touches a client that carries a guest's coordinates. Idempotent, data-only (no schema change).
try {
  const split = require('./utils/icalPlaceholderClientsMigration').splitSharedIcalPlaceholderClients(db);
  if (split.movedReservations > 0 || split.renamedClients > 0) {
    console.log(`[ical-clients] ${split.movedReservations} séjour(s) iCal détaché(s) de ${split.splitClients} client(s) partagé(s), ${split.renamedClients} client(s) renommé(s).`);
  }
} catch (err) {
  console.warn('[ical-clients] séparation des clients iCal partagés impossible :', err.message);
}

// ---------- ARRIVAL COMPLEMENT LOST AT CREATION ----------
// specs/sas/force-item-to-complement.md rule 18. `insertReservation` used to drop `complementAmount`, so a
// stay created with a line routed to the complement asked for nothing at the SAS until its first save.
// Restores it on the rows never saved since, and only where the row's own totals prove the gap; each
// repair is logged here and written to the reservation's history. Placed after every guarded column
// migration, and idempotent via `migrations.created_complement_amount_repaired_v1`.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'created_complement_amount_repaired_v1';
  const ran = db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName);
  if (!ran) {
    const { runCreatedComplementRepair } = require('./utils/createdComplementRepair');
    const tx = db.transaction(() => {
      const result = runCreatedComplementRepair(db);
      if (!result) return;
      const { repaired } = result;
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      const detail = repaired.map((r) => `${r.reservationNumber || `#${r.id}`} → ${r.amount} €`).join(', ');
      // eslint-disable-next-line no-console
      console.log(`[migration:created-complement-amount] repaired ${repaired.length} reservation(s)${detail ? ` : ${detail}` : ''}`);
    });
    tx();
  }
}

// ---------- A 0 € ACOMPTE HAS NO DEADLINE (specs/payments/disable-deposit-per-reservation.md rule 11) ----------
// Rows stored before rule 10 kept the deadline of an acompte switched off. Cleared once, where nothing
// was ever paid on the acompte, with the count logged. Idempotent via `migrations`.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'zero_deposit_deadline_cleared_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runZeroDepositDeadlineCleanup } = require('./utils/zeroDepositDeadlineCleanup');
    db.transaction(() => {
      const cleared = runZeroDepositDeadlineCleanup(db);
      if (cleared == null) return;
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      // eslint-disable-next-line no-console
      console.log(`[migration:zero-deposit-deadline] cleared the deadline of ${cleared} reservation(s) with a 0 € acompte`);
    })();
  }
}

// ---------- THE LINKS OF A CONVERTED DEVIS FOLLOW ITS STAY (specs/site/public-online-payment.md rule 16) ----------
// A link minted on a devis kept billing the devis's amount after the stay it became was re-priced. Once,
// the open ones that no longer match their stay are retired (never a paid one) with the remote-deactivation
// marker, so the poll deactivates them — or books them at what was received. Idempotent via `migrations`.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'stale_links_of_converted_devis_retired_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    db.transaction(() => {
      const retired = require('./utils/staleLinksOfStay').retireStaleLinksOfConvertedDevis(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      // eslint-disable-next-line no-console
      console.log(`[migration:stale-links-of-converted-devis] retired ${retired.length} link(s)`);
    })();
  }
}

// ---------- OPEN ORPHAN PAYMENT LINKS WITHDRAWN (specs/payments/payment-link-lifecycle.md rule 5) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  require('./utils/orphanPaymentLinksMigration').runOrphanPaymentLinksMigration(db);
}

// ---------- OPEN LINKS GET 36 H FROM THE INSTALL (specs/payments/payment-link-lifecycle.md rule 34) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  require('./utils/paymentLinkValidityBackfill').runPaymentLinkValidityBackfill(db);
}

// ---------- DATES TAKEN (specs/payments/payment-link-lifecycle.md rules 10, 43) ----------
// One row per stay whose link was withdrawn because another stay took its nights: the notice of rule 43 claims it
// (`sending`) before it sends, so a stay is told once. The links already on taken nights at the upgrade are withdrawn
// once and their rows seeded `not-sent` / `upgrade` (dashboard only, never a guest e-mail).
db.exec(`
  CREATE TABLE IF NOT EXISTS dates_taken_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservationId INTEGER NOT NULL UNIQUE,
    takenByReservationId INTEGER,
    emailLogId INTEGER,
    noticeStatus TEXT NOT NULL CHECK (noticeStatus IN ('sending', 'sent', 'not-sent')),
    noticeReason TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    acknowledgedAt TEXT
  )
`);
// Review of #912 (m1) — a table created before `sending` existed is rebuilt once with it.
require('./utils/datesTakenUpgradeMigration').widenNoticeStatuses(db);
if (process.env.SKIP_MIGRATIONS !== 'true') {
  require('./utils/datesTakenUpgradeMigration').runDatesTakenUpgradeMigration(db);
  // Rule 64 — the guest notice never follows a withdrawal older than this version.
  require('./utils/datesTakenUpgradeMigration').runDatesTakenNoticeBacklog(db);
}

// ---------- REQUEST E-MAILS STATE THE LINK'S END (specs/payments/payment-link-lifecycle.md rule 36) ----------
// Untouched default templates only; an edited side keeps its text.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  require('./utils/migrateValidUntilSentence').runValidUntilSentenceMigration(db);
  // Rule 59 — then in a block a rolled-back release drops whole (never « valable jusqu'au . »).
  require('./utils/migrateValidUntilSentence').runValidUntilBlockMigration(db);
}

// ---------- CLIENT HISTORY (specs/resources/outside-booking-client-record.md rule 17) ----------
// One line per write on a client record. It names the person, so it goes with the client: every deletion path
// (Clients page, purge, iCal placeholders, property removal) is covered by one trigger (rule 17c). Additive and idempotent.
db.exec(`
  CREATE TABLE IF NOT EXISTS client_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    clientId INTEGER NOT NULL,
    eventType TEXT NOT NULL DEFAULT 'update',
    source TEXT NOT NULL DEFAULT '',
    actor TEXT,
    changesJson TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_client_history_client ON client_history(clientId);
  CREATE TRIGGER IF NOT EXISTS client_history_goes_with_client AFTER DELETE ON clients
  BEGIN
    DELETE FROM client_history WHERE clientId = OLD.id;
  END;
`);

// ---------- HISTORY OUTLIVES THE STAY (specs/platforms/ical-cancellation-approval.md rules 11, 14) ----------
// `reservation_history` no longer cascades with `reservations`: the audit trail of a deleted stay —
// the « Suppression iCal approuvée » row first — must survive the delete. Table rebuild, every row kept.
{
  const migrationName = 'reservation_history_outlives_reservation_v1';
  const { keepHistoryBeyondReservation } = require('./utils/reservationHistoryKeepMigration');
  const copied = keepHistoryBeyondReservation(db);
  if (copied !== null) console.log(`[history] ${copied} ligne(s) d'historique conservée(s) au-delà de la suppression du séjour.`);
  db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
}

// `property_resource_prices.price` becomes nullable: NULL = « inherits the resource's base price »
// (specs/options/options-resources-ux.md rule 28). Table rebuild, every row and value kept as stored.
{
  const migrationName = 'resource_property_price_nullable_v1';
  const { makeResourcePriceNullable } = require('./utils/resourcePriceNullableMigration');
  const copied = makeResourcePriceNullable(db);
  if (copied !== null) console.log(`[resources] property_resource_prices.price accepte NULL — ${copied} ligne(s) conservée(s) telles quelles.`);
  db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
}

// ---------- VAT REGIME PERIODS (specs/accounting/vat-optional-mode.md rule 22) ----------
require('./utils/vatRegimeMigration').runVatRegimeMigration(db);

// ---------- PRICING LINES (specs/pricing/pricing-components.md rules 74-79, PR B) ----------
// Line ids, the sale columns of the lines, the refund columns and tables, the allocations: additions and backfills from stored
// data, no amount rewritten, a second boot changes nothing. The nettings that need the models run later (`index.js`).
require('./utils/pricingLinesMigration').runPricingLinesMigration(db);
// PR C: the outside-sale tables, the payment link and e-mail log targets, the true lines (and the schema floor), see pricingSalesMigration.js.
// T10 (the true lines) waits while this release is the target of an update its helper has not verified (self-update rule 31): a rollback then
// lands on a database the previous release runs; `index.js` runs it once the helper wrote `done`.
require('./utils/pricingSalesMigration').runPricingSalesMigration(db, { deferTrueLines: require('./utils/updateVerification').thisReleaseAwaitsVerification() });
// PR C (rule 8): the extra guests and the tax a sale reads as stored; their backfill needs the models and runs from `index.js`.
require('./utils/pricingStoredFiguresMigration').runPricingStoredFiguresMigration(db);

// specs/emails/outside-stay-email-log.md §5 — what an e-mail of no stay says about itself (its kind, label, key, owner, client, place and fiche).
// Additive and idempotent; existing rows keep NULL and behave as before.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'email_log_outside_stay_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    db.transaction(() => {
      const have = new Set(db.prepare('PRAGMA table_info(email_log)').all().map((c) => c.name));
      for (const column of ['kind', 'label', 'mailKey', 'ownerPluginId', 'clientLabel', 'placeLabel', 'ficheUrl']) {
        if (!have.has(column)) db.exec(`ALTER TABLE email_log ADD COLUMN ${column} TEXT`);
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_email_log_mail_key ON email_log(mailKey)');
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
    })();
  }
}

// ---------- REJEU DU BASELINE ----------
// Voir la note en tete de fichier : quand la premiere passe de schema.sql s'est interrompue sur
// une base existante, les migrations gardees ci-dessus ont depuis ajoute les colonnes
// manquantes, donc rejouer le baseline cree maintenant ce qu'il n'avait pas pu creer. Chaque
// instruction etant `IF NOT EXISTS`, c'est un no-op dans le cas nominal. Un echec ici est un
// vrai probleme de schema : on le laisse remonter plutot que de demarrer le serveur sur une
// base a moitie migree.
if (baselineDeferredError) {
  db.exec(SCHEMA_SQL);
  console.log('[schema] baseline rejoue avec succes apres les migrations gardees.');
}

// ---------- DUPLICATES THE OLD « PLATFORM DISABLED » FILTER HID (specs/planning/calendar-property-parity.md rules 23-24) ----------
// Runs after the baseline replay (the money tables it reads exist) and before any read: the filter is gone
// from reservationsModel.list(), so a hidden stay that sits on a visible one must already be set aside by
// then. Idempotent — a second run finds no `kind = 'reservation'` candidate left, and the `migrations` row
// records it anyway.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'calendar_parity_superseded_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { setAsideDuplicates } = require('./utils/supersededDuplicates');
    const { superseded, flagged, keptVisible } = setAsideDuplicates(db);
    const ids = (list) => (list.length ? list.join(', ') : 'aucun');
    console.log(`[migration:${migrationName}] ${superseded.length} doublon(s) écarté(s) (${ids(superseded.map((s) => s.id))}) ; `
      + `${flagged.length} séjour(s) signalé(s) en conflit de dates (${ids(flagged)}) ; `
      + `${keptVisible.length} séjour(s) masqué(s) redevenu(s) visible(s) (${ids(keptVisible)}).`);
    db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
  }
}

// ---------- CANCELLATION NOTICE NAMES « LA SOMME » KEPT (specs/payments/payment-schedule-and-cancellation.md rule 61) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'cancellation_notice_kept_sum_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runCancellationNoticeKeptSumMigration } = require('./utils/migrateCancellationNoticeKeptSum');
    const updated = db.transaction(() => {
      const count = runCancellationNoticeKeptSumMigration(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:${migrationName}] ${updated} cancellation notice field(s) now name the sum kept`);
  }
}

// ---------- CANCELLATION NOTICE OPENS NEUTRAL (specs/payments/payment-schedule-and-cancellation.md rule 63) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'cancellation_notice_neutral_opening_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runCancellationNoticeNeutralOpeningMigration } = require('./utils/migrateCancellationNoticeNeutralOpening');
    const updated = db.transaction(() => {
      const count = runCancellationNoticeNeutralOpeningMigration(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:${migrationName}] ${updated} cancellation notice field(s) now open without a reason`);
  }
}

// ---------- SESSION CONFIRMATIONS READ WARM (specs/emails/session-confirmation-warm-and-calendar.md rule 7) ----------
// The two confirmations a bath visitor gets are rewritten only where the stored text is still, byte for byte, the previous default; a reworded template is left as it is.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'session_confirmation_warm_text_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runSessionConfirmationWarmTextMigration } = require('./utils/migrateSessionConfirmationWarmText');
    const updated = db.transaction(() => {
      const count = runSessionConfirmationWarmTextMigration(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:${migrationName}] ${updated} session confirmation template(s) now read warm`);
  }
}

// ---------- THE SESSION CONFIRMATIONS GIVE THE LINK OF « MON BAIN » (specs/guest-app/guest-app-bath-session-access.md rule 3) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'session_app_link_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runSessionAppLinkMigration } = require('./utils/migrateSessionAppLink');
    const updated = db.transaction(() => {
      const count = runSessionAppLinkMigration(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:${migrationName}] ${updated} session confirmation template(s) now give the link of Mon bain`);
  }
}

// ---------- THE WEBSITE CONFIRMATION SAYS « RÉGLÉ EN LIGNE » ONLY WHEN IT WAS (specs/guest-app/guest-app-bath-session-access.md rule 4) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'session_paid_line_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runSessionPaidLineMigration } = require('./utils/migrateSessionPaidLine');
    const updated = db.transaction(() => {
      const count = runSessionPaidLineMigration(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:${migrationName}] ${updated} session confirmation template(s) now print the online payment only when there was one`);
  }
}

// ---------- « SOLDE REÇU » NAMES WHAT THE PLAN COLLECTED (specs/payments/online-payment-notices.md rule 9) ----------
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const migrationName = 'balance_received_amount_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runBalanceReceivedAmountMigration } = require('./utils/migrateBalanceReceivedAmount');
    const updated = db.transaction(() => {
      const count = runBalanceReceivedAmountMigration(db);
      db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
      return count;
    })();
    console.log(`[migration:${migrationName}] ${updated} balance receipt field(s) now name the amount received`);
  }
}

// ---------- PROPERTY DISPLAY ORDER (specs/settings/property-display-order.md) ----------
// The column is added once; the ranks are seeded from the alphabetical order the lists had, so nothing moves on install.
{
  const propCols = db.prepare('PRAGMA table_info(properties)').all().map((c) => c.name);
  if (!propCols.includes('sortOrder')) {
    db.transaction(() => {
      db.exec('ALTER TABLE properties ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0');
      require('./utils/propertyOrder').seedFromAlphabeticalOrder(db);
    })();
  }
}

// ---------- DB HYGIENE — Bloc 0 ----------
// See specs/tech/db-hygiene-quick-wins.md and utils/dbHygiene.js for the contract.
require('./utils/dbHygiene').applyHygiene(db);

// Which stays a request wrote, for the open fiche (specs/reservations/reservation-fiche-concurrency.md rule 6).
require('./utils/stayWriteTrail').install(db);
// One compiled statement per SQL text (pricing-components rule 48, handle-wide since loop t19). Last: over every prepare wrapper.
require('./utils/statementCache').install(db);

module.exports = db;
