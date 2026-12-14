/**
 * Account security, iCal placeholder clients, complement repairs, and the lifecycle of payment links and dates taken.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runAccountSecurityAndPaymentLinks(db) {
  // ---------- ACCOUNT SECURITY (specs/hosting/hosting-h2-account-security.md §5) ----------
  // Reset links, second step, backup codes, account history, support access and its log, and the
  // disabled « Support GuestFlow » user. Additive, idempotent.
  require('../../domains/settings/utils/accountSecuritySchema').applyAccountSecuritySchema(db);
  require('../../domains/emails/models/pushSubscriptionsCleanup').pruneIneligiblePushSubscriptions(db);

  // ---------- iCal PLACEHOLDER CLIENTS (specs/platforms/ical-import-hardening.md rule 1) ----------
  // Before 2026-10-18 every iCal stay without a guest name shared one placeholder client per feed, so a
  // guest written onto one fiche landed on all of them. Gives each such stay its own placeholder; never
  // touches a client that carries a guest's coordinates. Idempotent, data-only (no schema change).
  try {
    const split = require('../../domains/calendar/models/icalPlaceholderClientsMigration').splitSharedIcalPlaceholderClients(db);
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
      const { runCreatedComplementRepair } = require('../../domains/reservations/models/createdComplementRepair');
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
      const { runZeroDepositDeadlineCleanup } = require('../../domains/payments/utils/zeroDepositDeadlineCleanup');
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
        const retired = require('../../domains/reservations/utils/staleLinksOfStay').retireStaleLinksOfConvertedDevis(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
        // eslint-disable-next-line no-console
        console.log(`[migration:stale-links-of-converted-devis] retired ${retired.length} link(s)`);
      })();
    }
  }

  // ---------- OPEN ORPHAN PAYMENT LINKS WITHDRAWN (specs/payments/payment-link-lifecycle.md rule 5) ----------
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    require('../orphanPaymentLinksMigration').runOrphanPaymentLinksMigration(db);
  }

  // ---------- OPEN LINKS GET 36 H FROM THE INSTALL (specs/payments/payment-link-lifecycle.md rule 34) ----------
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    require('../paymentLinkValidityBackfill').runPaymentLinkValidityBackfill(db);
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
  require('../datesTakenUpgradeMigration').widenNoticeStatuses(db);
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    require('../datesTakenUpgradeMigration').runDatesTakenUpgradeMigration(db);
    // Rule 64 — the guest notice never follows a withdrawal older than this version.
    require('../datesTakenUpgradeMigration').runDatesTakenNoticeBacklog(db);
  }

  // ---------- REQUEST E-MAILS STATE THE LINK'S END (specs/payments/payment-link-lifecycle.md rule 36) ----------
  // Untouched default templates only; an edited side keeps its text.
  if (process.env.SKIP_MIGRATIONS !== 'true') {
    require('../migrateValidUntilSentence').runValidUntilSentenceMigration(db);
    // Rule 59 — then in a block a rolled-back release drops whole (never « valable jusqu'au . »).
    require('../migrateValidUntilSentence').runValidUntilBlockMigration(db);
  }
}

module.exports = { run: runAccountSecurityAndPaymentLinks };
