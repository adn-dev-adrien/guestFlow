// specs/accounting/online-sale-invoices.md rule 16 and qonto-online-payouts rule 19 (wording, loop-dec2 reconciliation-c6) — a hint pointing at a GuestFlow
// page says « Paramètres › … », never « Réglages » (the Studio's own group): the Qonto reconnection hints of the invoice issuer and of the attachments.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
for (const file of ['invoiceIssuer.js', path.join('reconciliation', 'saleInvoiceAttachments.js')]) {
  test(`${file} — « Reconnecter Qonto » points at Paramètres › Paiements en ligne`, () => {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const hints = source.match(/'Reconnecter Qonto[^']*'/g) || [];
    assert.ok(hints.length > 0, 'the hint is still there');
    hints.forEach((hint) => {
      assert.match(hint, /Paramètres › Paiements en ligne/);
      assert.doesNotMatch(hint, /Réglages/);
    });
  });
}
