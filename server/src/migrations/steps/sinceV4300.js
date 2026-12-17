/**
 * The boot migrations of the changes made after v4.30.0, the last release the only instance (production) has installed
 * (specs/tech/migrations-baseline.md). `schema.sql` already holds their end state, so a fresh database runs them as no-ops; a
 * v4.30.0 database is brought up to date here. Pruned (file and entry in `db/bootstrap.js`) once production has run them.
 *
 * - specs/payments/quote-full-or-installments.md § 5 (lot 2): `reservations.quoteOfferSnapshot`, the direct-stay payment policy
 *   (`app_settings.directDepositEnabled`, `quoteInstallmentsEnabled`), the `installment-deposit` payment-link type and the
 *   devis payment events.
 * - specs/options/option-day-evening-prices.md § 5: `options.momentPricing`, `momentPrices`, `momentClockResourceId` (off for every existing option).
 * - specs/accounting/stay-invoices.md § 5: `clients.qontoClientId`, the Qonto client made once for a guest and reused by every invoice.
 * - rules 12-13 of the same spec: the money templates gain the bank-transfer block, the site quote its two choices; only a
 *   stored body still equal to the previous shipped copy is rewritten (the template seed is insert-only).
 */

function run(db) {
  if (!db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'quoteOfferSnapshot')) {
    db.exec('ALTER TABLE reservations ADD COLUMN quoteOfferSnapshot TEXT');
  }
  if (!db.prepare('PRAGMA table_info(clients)').all().some((c) => c.name === 'qontoClientId')) {
    db.exec('ALTER TABLE clients ADD COLUMN qontoClientId TEXT');
  }
  const optionColumns = db.prepare('PRAGMA table_info(options)').all().map((c) => c.name);
  for (const [name, definition] of [
    ['momentPricing', 'INTEGER NOT NULL DEFAULT 0'], ['momentPrices', 'TEXT'], ['momentClockResourceId', 'INTEGER'],
  ]) {
    if (!optionColumns.includes(name)) db.exec(`ALTER TABLE options ADD COLUMN ${name} ${definition}`);
  }
  require('../directPaymentMigration').runDirectPaymentMigration(db);
  require('../devisPaymentsMigration').runDevisPaymentsMigration(db);

  const migrationName = 'quote_transfer_blocks_v1';
  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(migrationName)) {
    const { runTransferBlocksMigration } = require('../migrateTransferBlocks');
    db.transaction(() => {
      const { action, updated } = runTransferBlocksMigration(db);
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run(migrationName);
      console.log(`[migration:quote-transfer-blocks] ${action} (${updated.join(', ') || 'none'})`);
    })();
  }
}

module.exports = { run };
