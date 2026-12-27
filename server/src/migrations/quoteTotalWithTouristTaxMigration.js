/**
 * Boot migration of the recap's total (specs/emails/site-quote-email.md rule 14h): a stored quote or payment mail that still holds the
 * shipped line « Montant total du séjour : {{finalPrice}} » (the price without the tourist tax) gets the total tourist tax included. A line
 * the operator rewrote is left alone. Idempotent.
 */
const KEYS = ['site_quote', 'deposit_request', 'deposit_reminder', 'balance_request', 'balance_reminder'];
// The whole shipped line only (it may follow a `{{/if}}` on the same line): a line the operator extended is theirs.
const LINES = [
  ['body', /(^|\}\})- Montant total du séjour : \{\{finalPrice\}\}$/gm, '$1- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}'],
  ['bodyEn', /(^|\}\})- Total stay amount: \{\{finalPrice\}\}$/gm, '$1- Total stay amount (tourist tax included): {{stayTotalWithTax}}'],
];

function run(db) {
  const rows = db.prepare(`SELECT id, body, bodyEn FROM email_templates WHERE stableKey IN (${KEYS.map(() => '?').join(', ')})`).all(...KEYS);
  let updated = 0;
  rows.forEach((row) => {
    const next = { body: row.body, bodyEn: row.bodyEn };
    LINES.forEach(([column, from, to]) => {
      if (typeof next[column] === 'string') next[column] = next[column].replace(from, to);
    });
    if (next.body === row.body && next.bodyEn === row.bodyEn) return;
    db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?').run(next.body, next.bodyEn, row.id);
    updated += 1;
  });
  return { updated };
}

module.exports = { run };
