/**
 * Boot migration of the per-devis installments switch (specs/payments/quote-installments-switch.md § 5, rule 10):
 *   - `reservations.quoteInstallmentsOffered` and `quoteInstallmentsCount`, NULL on every existing row (follows the general setting, 3 installments);
 *   - the quote e-mail templates whose body still holds the shipped 3-row « Option 2 » block verbatim get the `quoteInstallmentsSchedule` block instead
 *     (an operator's own edit is left alone). Idempotent: a template already migrated no longer holds the old block.
 */
const { QUOTE_SCHEDULE_OLD, QUOTE_SCHEDULE_NEW } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

function runQuoteInstallmentsSwitchMigration(db) {
  const columns = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  for (const name of ['quoteInstallmentsOffered', 'quoteInstallmentsCount']) {
    if (!columns.includes(name)) db.exec(`ALTER TABLE reservations ADD COLUMN ${name} INTEGER`);
  }
  const swap = (text, lang) => (typeof text === 'string' && text.includes(QUOTE_SCHEDULE_OLD[lang]) ? text.split(QUOTE_SCHEDULE_OLD[lang]).join(QUOTE_SCHEDULE_NEW[lang]) : text);
  const update = db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?');
  const updated = [];
  db.transaction(() => {
    for (const t of db.prepare('SELECT id, body, bodyEn FROM email_templates').all()) {
      const body = swap(t.body, 'fr');
      const bodyEn = swap(t.bodyEn, 'en');
      if (body === t.body && bodyEn === t.bodyEn) continue;
      update.run(body, bodyEn, t.id);
      updated.push(t.id);
    }
  })();
  return { updated };
}

module.exports = { runQuoteInstallmentsSwitchMigration };
