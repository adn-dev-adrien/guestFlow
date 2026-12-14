/**
 * One-shot (specs/payments/online-payment-notices.md rule 9, loop r1 C4): the seeded « Solde reçu » receipt named `{{balanceAmount}}`, which is 0
 * on a stay with an installment plan. It now names `{{balanceReceivedAmount}}`. Only a body that is still EXACTLY the previous shipped
 * default is rewritten, in French and in English; a body the operator reworded is left as it is. Returns the number of fields updated.
 */

function runBalanceReceivedAmountMigration(db) {
  const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
  const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'balance_received');
  const row = db.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'balance_received'").get();
  if (!shipped || !row) return 0;
  let updated = 0;
  for (const column of ['body', 'bodyEn']) {
    const after = shipped[column];
    const before = after.split('{{balanceReceivedAmount}}').join('{{balanceAmount}}');
    if (before === after || String(row[column] || '') !== before) continue;
    db.prepare(`UPDATE email_templates SET ${column} = ?, updatedAt = datetime('now') WHERE id = ?`).run(after, row.id);
    updated += 1;
  }
  return updated;
}

module.exports = { runBalanceReceivedAmountMigration };
