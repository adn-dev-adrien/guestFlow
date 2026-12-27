/**
 * Boot migration of the payment-link mail of a gift voucher (specs/site/payment-failure-fallback.md rule 10, loop dec3 hourly-gift-8): the
 * stored `voucher_payment_link` body that still holds the shipped sentence « Le lien reste valable une heure. » says it through the
 * `{{linkValidity}}` token instead, as the link of a request lives 48 h. A body whose sentence was rewritten is left alone. Idempotent.
 */
const SENTENCES = [
  ['body', 'Le lien reste valable une heure.', 'Le lien reste valable {{linkValidity}}.'],
  ['bodyEn', 'The link stays valid for one hour.', 'The link stays valid for {{linkValidity}}.'],
];

function run(db) {
  const row = db.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'voucher_payment_link'").get();
  if (!row) return { updated: false };
  const next = { body: row.body, bodyEn: row.bodyEn };
  SENTENCES.forEach(([column, from, to]) => {
    if (typeof next[column] === 'string') next[column] = next[column].split(from).join(to);
  });
  const updated = next.body !== row.body || next.bodyEn !== row.bodyEn;
  if (updated) db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?').run(next.body, next.bodyEn, row.id);
  return { updated };
}

module.exports = { run };
