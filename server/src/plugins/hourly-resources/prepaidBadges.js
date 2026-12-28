/**
 * What paid a session in advance, one badge per instrument (specs/gift-vouchers/voucher-paid-badge.md rule 1):
 * `[{ label, amountCents, text }]`, `text` = « Bon cadeau · 120 € », from the sale's `paidByOf` rows (kind `prepaid`).
 * `frenchEuros` comes from the core `money` module, the label from the instrument's own tender.
 */
function prepaidBadgesOf(paidBy, frenchEuros) {
  const byLabel = new Map();
  for (const paid of paidBy) {
    if (paid.kind === 'prepaid') byLabel.set(paid.label, (byLabel.get(paid.label) || 0) + Number(paid.amountCents));
  }
  return [...byLabel].map(([label, amountCents]) => ({ label, amountCents, text: `${label} · ${frenchEuros(amountCents / 100)}` }));
}

module.exports = { prepaidBadgesOf };
