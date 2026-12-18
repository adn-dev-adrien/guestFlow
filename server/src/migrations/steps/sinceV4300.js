/**
 * The boot migrations of the changes made after v4.30.0, the last release the only instance (production) has installed
 * (specs/tech/migrations-baseline.md). `schema.sql` already holds their end state, so a fresh database runs them as no-ops; a
 * v4.30.0 database is brought up to date here. Pruned (file and entry in `db/bootstrap.js`) once production has run them.
 *
 * - specs/payments/quote-full-or-installments.md § 5 (lot 2): `reservations.quoteOfferSnapshot`, the direct-stay payment policy
 *   (`app_settings.directDepositEnabled`, `quoteInstallmentsEnabled`), the `installment-deposit` payment-link type and the
 *   devis payment events.
 * - specs/payments/quote-installments-switch.md § 5, rule 10: `reservations.quoteInstallmentsOffered` / `quoteInstallmentsCount`, and the quote
 *   e-mail templates still holding the shipped 3-row block gain the `quoteInstallmentsSchedule` token.
 * - specs/options/option-day-evening-prices.md § 5: `options.momentPricing`, `momentPrices`, `momentClockResourceId` (off for every existing option).
 * - specs/accounting/stay-invoices.md § 5: `clients.qontoClientId`, the Qonto client made once for a guest and reused by every invoice.
 * - rules 12-13 of the same spec: the money templates gain the bank-transfer block, the site quote its two choices; only a
 *   stored body still equal to the previous shipped copy is rewritten (the template seed is insert-only).
 * - specs/payments/deposit-blocks-the-dates.md rules 28-29: the payment e-mail templates still holding a shipped « avant le » date or the old
 *   « dates bloquées » sentence get « jusqu'au » and the single dates sentence (an edited template is left alone and named in the log).
 * - specs/devis/devis-send-by-email.md rule 6a: the quote template's default choices block puts each link under its option; the template is named « Devis ».
 * - specs/emails/guest-email-sequence.md rule 40: the Wi-Fi blocks leave every stored e-mail template and the `noWifi` /
 *   `wifiParagraph` stay texts are deleted.
 */

// The shipped blocks hold no nested `{{#if}}`, so a lazy match up to the first `{{/if}}` takes exactly one block.
const WIFI_BLOCK = /\{\{#if\s+(?:hasWifiParagraph|hasArrivalWifiParagraph)\s*\}\}[\s\S]*?\{\{\/if\}\}/g;
const WIFI_VARIABLE = /\{\{(?:wifiParagraph|arrivalWifiParagraph)\}\}/g;
const withoutWifi = (text) => (typeof text === 'string' ? text.replace(WIFI_BLOCK, '').replace(WIFI_VARIABLE, '') : text);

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
  require('../quoteInstallmentsSwitchMigration').runQuoteInstallmentsSwitchMigration(db);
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

  if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get('emails_without_wifi_v1')) {
    db.transaction(() => {
      const update = db.prepare('UPDATE email_templates SET subject = ?, body = ?, subjectEn = ?, bodyEn = ? WHERE id = ?');
      for (const t of db.prepare('SELECT id, subject, body, subjectEn, bodyEn FROM email_templates').all()) {
        update.run(withoutWifi(t.subject), withoutWifi(t.body), withoutWifi(t.subjectEn), withoutWifi(t.bodyEn), t.id);
      }
      db.prepare("DELETE FROM stay_texts WHERE key IN ('noWifi', 'wifiParagraph')").run();
      db.prepare('INSERT INTO migrations (name) VALUES (?)').run('emails_without_wifi_v1');
    })();
  }

  const { updated } = require('../paymentDueUntilWordingMigration').runPaymentDueUntilWordingMigration(db);
  if (updated.length) console.log(`[migration:payment-due-until-wording] templates updated (${updated.join(', ')})`);

  if (require('../quoteChoicesLinkPlacementMigration').runQuoteChoicesLinkPlacementMigration(db).updated) console.log('[migration:quote-choices-link-placement] site_quote updated');
}

module.exports = { run };
