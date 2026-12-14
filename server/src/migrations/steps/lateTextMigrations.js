/**
 * Duplicates hidden by the old platform filter, the late e-mail text rewrites and the property display order.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runLateTextMigrations(db) {
  // ---------- DUPLICATES THE OLD « PLATFORM DISABLED » FILTER HID (specs/planning/calendar-property-parity.md rules 23-24) ----------
  // Runs after the baseline replay (the money tables it reads exist) and before any read: the filter is gone
  // from reservationsModel.list(), so a hidden stay that sits on a visible one must already be set aside by
  // then. Idempotent — a second run finds no `kind = 'reservation'` candidate left, and the `migrations` row
  // records it anyway.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    const migrationName = 'calendar_parity_superseded_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
      const { setAsideDuplicates } = require('../../domains/reservations/utils/supersededDuplicates');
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
      const { runCancellationNoticeKeptSumMigration } = require('../migrateCancellationNoticeKeptSum');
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
      const { runCancellationNoticeNeutralOpeningMigration } = require('../migrateCancellationNoticeNeutralOpening');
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
      const { runSessionConfirmationWarmTextMigration } = require('../migrateSessionConfirmationWarmText');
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
      const { runSessionAppLinkMigration } = require('../migrateSessionAppLink');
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
      const { runSessionPaidLineMigration } = require('../migrateSessionPaidLine');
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
      const { runBalanceReceivedAmountMigration } = require('../migrateBalanceReceivedAmount');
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
        require('../../domains/catalogue/utils/propertyOrder').seedFromAlphabeticalOrder(db);
      })();
    }
  }
}

module.exports = { run: runLateTextMigrations };
