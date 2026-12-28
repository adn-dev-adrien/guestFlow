/**
 * Boot migration of the recap's total (specs/emails/site-quote-email.md rule 14h): a stored quote, payment or confirmation mail that still
 * holds a shipped line printing {{finalPrice}} (the price without the tourist tax) gets the total tourist tax included. A line the operator
 * rewrote is left alone. Idempotent.
 */
const KEYS = ['site_quote', 'deposit_request', 'deposit_reminder', 'balance_request', 'balance_reminder', 'reservation_confirmation'];
// The whole shipped line only (it may follow a `{{/if}}` or `{{#if …}}` on the same line): a line the operator extended is theirs.
const NEW_FR = '$1- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}';
const NEW_EN = '$1- Total stay amount (tourist tax included): {{stayTotalWithTax}}';
const LINES = [
  ['body', /(^|\}\})- Montant total du séjour : \{\{finalPrice\}\}$/gm, NEW_FR],
  ['bodyEn', /(^|\}\})- Total stay amount: \{\{finalPrice\}\}$/gm, NEW_EN],
  ['body', /(^|\}\})- Montant du séjour : \{\{finalPrice\}\}$/gm, NEW_FR],
  ['bodyEn', /(^|\}\})- Stay amount: \{\{finalPrice\}\}$/gm, NEW_EN],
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
