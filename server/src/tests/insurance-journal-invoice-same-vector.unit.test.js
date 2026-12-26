/**
 * specs/payments/cancellation-insurance.md rule 36 — the journal's receipt cut and the invoices' insurance share allocate a payment over the SAME vector
 * [other options, premium, margin], so they agree to the cent with any number of VAT classes among the other options. Fictional data only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { cutReceipt } = require('../domains/finance/utils/accounting/receiptLineCut');
const { insuranceOf } = require('../domains/payments/utils/stayPaymentsRead');

const REGIME = { regime: 'subject', rate: 10 };
const classes = ['options', 'drinks', 'catering'];

function both(others, ins, shareCents, payCents) {
  const lines = [
    ...others.map(([vatClass, totalCents]) => ({ kind: 'option', vatClass, totalCents })),
    { kind: 'option', vatClass: 'options', totalCents: ins[0], insurancePremiumCents: ins[1], insuranceMarginVatRate: 20 },
    ...(shareCents ? [{ kind: 'stayDiscount', vatClass: null, totalCents: -shareCents, optionsShareCents: shareCents }] : []),
  ];
  const bucketCents = others.reduce((sum, [, cents]) => sum + cents, 0) - shareCents + ins[0];
  const cut = cutReceipt({ kind: 'balance', encaissementTtc: payCents / 100, taxTtc: 0, fraction: 1, buckets: [{ name: 'options', ht: bucketCents / 100, vat: 0, ratePercent: 10 }], commission: null }, { regime: REGIME, saleLines: lines });
  const ttc = (name, rate) => cut.buckets.filter((b) => b.name === name && b.ratePercent === rate).reduce((sum, b) => sum + Math.round((b.ht + b.vat) * 100), 0);
  const read = { optionLines: () => [...others.map(([, totalCents]) => ({ totalCents, premiumCents: null, marginVatRate: 0 })), { totalCents: ins[0], premiumCents: ins[1], marginVatRate: 20 }] };
  const stay = shareCents ? { stayDiscountAmount: shareCents / 100, stayDiscountShares: JSON.stringify({ accommodation: 0, options: shareCents / 100, resources: 0 }) } : {};
  return { journal: [ttc('insurancePremium', 0), ttc('options', 20)], invoice: insuranceOf(read, stay, 10, payCents), bucketCents };
}

test('rule 36 — two other classes and an all-premium insurance line, 1,01 €: premium 0,34 on the journal and on the invoice', () => {
  const { journal, invoice } = both([['options', 1000], ['drinks', 1000]], [1000, 1000], 0, 101);
  assert.deepEqual(journal, [34, 0]);
  assert.deepEqual([invoice.premiumCents, invoice.marginCents], [34, 0]);
});

test('rule 36 — sweep of 600 fixed cases: journal premium and margin equal the invoice share to the cent', () => {
  let seed = 7;
  const next = (max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return 1 + (seed % max); };
  for (let i = 0; i < 600; i++) {
    const others = Array.from({ length: 1 + (i % 3) }, (_, k) => [classes[(i + k) % 3], 100 + next(30000)]);
    const total = 500 + next(10000);
    const ins = [total, next(total)];
    const sum = others.reduce((s, [, c]) => s + c, 0);
    const share = i % 3 === 0 ? 0 : next(sum);
    const pay = next(sum - share + total);
    const { journal, invoice } = both(others, ins, share, pay);
    assert.deepEqual(journal, [invoice.premiumCents, invoice.marginCents], JSON.stringify({ others, ins, share, pay }));
  }
});
