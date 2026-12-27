// specs/accounting/journal-on-bank-credit-day.md rule 14 — a voucher sold online lists its sale with the key its payment link and bank credit carry (its order), so the journal finds its credit.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createBooks } = require('../books');

const voucher = (over) => ({
  id: 4, orderId: 6, number: 'BC-2026-0004', amountCents: 7000, senderName: 'Camille', paymentMethod: 'card', issuedAt: '2026-12-12T13:55:30.646Z', // date-literal-ok: the suite runs on its own clock, never the real today
  vatLines: JSON.stringify([{ ratePercent: 20, htCents: 5833, vatCents: 1167 }]), ...over,
});
const sales = (v) => createBooks({ vouchers: { find: () => v, issuedBetween: () => [v] }, refunds: { openedBetween: () => [] } })
  .salesBetween({ from: '2026-12-12', to: '2026-12-12' }); // date-literal-ok: the suite runs on its own clock, never the real today

test('rule 14 — each sale of a voucher carries the credit key of its order; a voucher with no order carries none', () => {
  assert.deepEqual(sales(voucher()).map((s) => [s.key, s.creditKey]), [['giftVoucher:4', 'giftVoucher:6']]);
  assert.equal('creditKey' in sales(voucher({ orderId: null }))[0], false);
});
