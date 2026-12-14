/**
 * Client history, history kept beyond the stay, VAT regime periods and the pricing lines.
 * Replayed in order by server/src/db/bootstrap.js (specs/tech/architecture-boundaries.md rule 8); the body is
 * the former inline block of database.js, unchanged.
 */

function runClientHistoryAndPricingLines(db) {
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
    const { keepHistoryBeyondReservation } = require('../reservationHistoryKeepMigration');
    const copied = keepHistoryBeyondReservation(db);
    if (copied !== null) console.log(`[history] ${copied} ligne(s) d'historique conservée(s) au-delà de la suppression du séjour.`);
    db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
  }

  // `property_resource_prices.price` becomes nullable: NULL = « inherits the resource's base price »
  // (specs/options/options-resources-ux.md rule 28). Table rebuild, every row and value kept as stored.
  {
    const migrationName = 'resource_property_price_nullable_v1';
    const { makeResourcePriceNullable } = require('../resourcePriceNullableMigration');
    const copied = makeResourcePriceNullable(db);
    if (copied !== null) console.log(`[resources] property_resource_prices.price accepte NULL — ${copied} ligne(s) conservée(s) telles quelles.`);
    db.prepare('INSERT OR IGNORE INTO migrations (name) VALUES (?)').run(migrationName);
  }

  // ---------- VAT REGIME PERIODS (specs/accounting/vat-optional-mode.md rule 22) ----------
  require('../vatRegimeMigration').runVatRegimeMigration(db);

  // ---------- PRICING LINES (specs/pricing/pricing-components.md rules 74-79, PR B) ----------
  // Line ids, the sale columns of the lines, the refund columns and tables, the allocations: additions and backfills from stored
  // data, no amount rewritten, a second boot changes nothing. The nettings that need the models run later (`index.js`).
  require('../../domains/pricing/models/pricingLinesMigration').runPricingLinesMigration(db);
  // PR C: the outside-sale tables, the payment link and e-mail log targets, the true lines (and the schema floor), see pricingSalesMigration.js.
  // T10 (the true lines) waits while this release is the target of an update its helper has not verified (self-update rule 31): a rollback then
  // lands on a database the previous release runs; `index.js` runs it once the helper wrote `done`.
  require('../pricingSalesMigration').runPricingSalesMigration(db, { deferTrueLines: require('../../domains/settings/utils/updateVerification').thisReleaseAwaitsVerification() });
  // PR C (rule 8): the extra guests and the tax a sale reads as stored; their backfill needs the models and runs from `index.js`.
  require('../pricingStoredFiguresMigration').runPricingStoredFiguresMigration(db);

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
}

module.exports = { run: runClientHistoryAndPricingLines };
