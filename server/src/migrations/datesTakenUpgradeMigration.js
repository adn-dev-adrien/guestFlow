/**
 * One-shot withdrawal of the links whose dates were already taken at the upgrade (specs/payments/payment-link-lifecycle.md
 * rules 10, 31, 37; decision (a) of the implementation plan, Adrien 2026-10-30).
 *
 * Before this version a stay holding its nights never withdrew anyone's link: an unpaid devis or reservation
 * overlapped since then still holds a payable link. At the first boot each of them is withdrawn (`dates-taken`,
 * the deactivation owed, so the first poll pass reads its payment then deactivates it, rule 33 when it was paid),
 * and its stay gets one `dates_taken_notices` row `not-sent` / `upgrade`: the dashboard lists it as « client non
 * prévenu », and no guest e-mail is ever sent for it (the notice of rule 43 claims a stay's row before sending,
 * and finds this one taken). No network call: database.js is synchronous. Idempotent via `migrations`.
 */

const MIGRATION_NAME = 'dates_taken_links_withdrawn_v1';

const eurosText = (cents) => `${(Number(cents || 0) / 100).toFixed(2).replace('.', ',')} €`;

function runDatesTakenUpgradeMigration(database, { now = new Date(), logger = console } = {}) {
  if (database.prepare('SELECT 1 FROM migrations WHERE name = ?').get(MIGRATION_NAME)) return { ran: false, withdrawn: [], seeded: 0 };
  const { withdrawLinksOverlapping } = require('../domains/payments/utils/paymentLinkLifecycle');
  const seed = database.prepare(`
    INSERT INTO dates_taken_notices (reservationId, takenByReservationId, noticeStatus, noticeReason, createdAt)
    VALUES (?, ?, 'not-sent', 'upgrade', ?)
    ON CONFLICT(reservationId) DO NOTHING
  `);
  const { withdrawn, seeded } = database.transaction(() => {
    const links = withdrawLinksOverlapping(database, { now });
    let count = 0;
    for (const link of links) count += Number(seed.run(link.stayId, link.takenByReservationId, now.toISOString()).changes);
    database.prepare('INSERT INTO migrations (name) VALUES (?)').run(MIGRATION_NAME);
    return { withdrawn: links, seeded: count };
  })();
  for (const link of withdrawn) {
    const outcome = link.remoteCancelPendingAt ? `deactivation owed at ${link.provider}` : 'no provider link to deactivate';
    logger.log(`[migration:dates-taken-links] link #${link.id} (${link.type}, ${eurosText(link.amountCents)}, stay ${link.stayId}) withdrawn: dates taken by stay ${link.takenByReservationId}; ${outcome}`);
  }
  logger.log(`[migration:dates-taken-links] ${withdrawn.length} link(s) withdrawn, ${seeded} notice row(s) seeded (not-sent, upgrade)`);
  return { ran: true, withdrawn, seeded };
}

// Rule 64 — the guest notice (rule 43) ships after the withdrawal it follows: a stay whose link was withdrawn for taken
// dates before this boot is never mailed for it. Each such stay without a row gets one `not-sent` / `upgrade` row
// (the dashboard card only). Plain SQL and utils, no model (review of #907, B1). Idempotent via `migrations`.
const BACKLOG_MIGRATION_NAME = 'dates_taken_notice_backlog_v1';

function runDatesTakenNoticeBacklog(database, { now = new Date(), logger = console } = {}) {
  if (database.prepare('SELECT 1 FROM migrations WHERE name = ?').get(BACKLOG_MIGRATION_NAME)) return { ran: false, seeded: 0 };
  const { takenByOf } = require('../domains/reservations/utils/datesTaken');
  const stays = database.prepare(`
    SELECT DISTINCT COALESCE(r.convertedReservationId, r.id) AS stayId
      FROM payment_links l JOIN reservations r ON r.id = l.reservationId
     WHERE l.cancelReason = 'dates-taken'
       AND NOT EXISTS (SELECT 1 FROM dates_taken_notices n WHERE n.reservationId = COALESCE(r.convertedReservationId, r.id))
     ORDER BY stayId
  `).all().map((row) => Number(row.stayId));
  const seed = database.prepare(`
    INSERT INTO dates_taken_notices (reservationId, takenByReservationId, noticeStatus, noticeReason, createdAt)
    VALUES (?, ?, 'not-sent', 'upgrade', ?)
    ON CONFLICT(reservationId) DO NOTHING
  `);
  const seeded = database.transaction(() => {
    let count = 0;
    for (const stayId of stays) {
      const holder = takenByOf(database, stayId);
      count += Number(seed.run(stayId, holder ? Number(holder.id) : null, now.toISOString()).changes);
    }
    database.prepare('INSERT INTO migrations (name) VALUES (?)').run(BACKLOG_MIGRATION_NAME);
    return count;
  })();
  logger.log(`[migration:dates-taken-notice] ${seeded} stay(s) withdrawn before this version: no guest notice (not-sent, upgrade)`);
  return { ran: true, seeded };
}

// Rule 64 (review of #912, m1) — the claim is `sending` until SMTP accepts. A table created with the earlier CHECK (`sent`,
// `not-sent`) is copied into one that allows it, rows and ids kept. Idempotent: reads the stored DDL.
function widenNoticeStatuses(database) {
  const ddl = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'dates_taken_notices'").get();
  if (!ddl || String(ddl.sql).includes("'sending'")) return false;
  database.transaction(() => {
    database.exec(`
      CREATE TABLE dates_taken_notices_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reservationId INTEGER NOT NULL UNIQUE,
        takenByReservationId INTEGER,
        emailLogId INTEGER,
        noticeStatus TEXT NOT NULL CHECK (noticeStatus IN ('sending', 'sent', 'not-sent')),
        noticeReason TEXT,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        acknowledgedAt TEXT
      );
      INSERT INTO dates_taken_notices_v2 (id, reservationId, takenByReservationId, emailLogId, noticeStatus, noticeReason, createdAt, acknowledgedAt)
        SELECT id, reservationId, takenByReservationId, emailLogId, noticeStatus, noticeReason, createdAt, acknowledgedAt FROM dates_taken_notices;
      DROP TABLE dates_taken_notices;
      ALTER TABLE dates_taken_notices_v2 RENAME TO dates_taken_notices;
    `);
  })();
  return true;
}

module.exports = { runDatesTakenUpgradeMigration, runDatesTakenNoticeBacklog, widenNoticeStatuses, MIGRATION_NAME, BACKLOG_MIGRATION_NAME };
