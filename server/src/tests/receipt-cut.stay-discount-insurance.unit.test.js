/**
 * specs/accounting/accountant-accounting-export.md rule 43 and specs/payments/cancellation-insurance.md rule 36 (loop dec3 dcompta) — a stay discount on the other options never
 * lowers the insurance line: the receipt cut weighs the options NET of the discount's share, taken off the lines it was granted on. Fictional data only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { cutReceipt } = require('../domains/finance/utils/accounting/receiptLineCut');

const REGIME = { regime: 'subject', rate: 10 };
const bucket = (name, ttc) => ({ name, ht: Math.round((ttc / 1.1) * 100) / 100, vat: Math.round((ttc - ttc / 1.1) * 100) / 100, ratePercent: 10 });
const entry = (ttc) => ({ kind: 'balance', encaissementTtc: ttc, taxTtc: 0, fraction: 1, buckets: [bucket('options', ttc)], commission: null });
// 100 € of cleaning, the 50 € insurance line (premium 40 €, margin VAT 20 %) and a 10 € stay discount on the options.
const lines = [
  { kind: 'option', vatClass: 'options', totalCents: 10000 },
  { kind: 'option', vatClass: 'options', totalCents: 5000, insurancePremiumCents: 4000, insuranceMarginVatRate: 20 },
  { kind: 'stayDiscount', vatClass: null, totalCents: -1000, optionsShareCents: 1000 },
];
const ttc = (b) => Math.round((b.ht + b.vat) * 100);
const at = (cut, name, rate) => cut.buckets.find((b) => b.name === name && b.ratePercent === rate);

test('rule 36 — fully paid: the premium is booked at its 40 €, the margin at 10 €, the cleaning bears the discount (90 €)', () => {
  const cut = cutReceipt(entry(140), { regime: REGIME, saleLines: lines });
  assert.equal(ttc(at(cut, 'insurancePremium', 0)), 4000);
  assert.equal(ttc(at(cut, 'options', 20)), 1000);
  assert.equal(ttc(at(cut, 'options', 10)), 9000);
});

test('rule 36 — a payment of 70 € of 140 €: the shares add up to the payment, at the same proportions', () => {
  const cut = cutReceipt(entry(70), { regime: REGIME, saleLines: lines });
  assert.deepEqual([ttc(at(cut, 'insurancePremium', 0)), ttc(at(cut, 'options', 20)), ttc(at(cut, 'options', 10))], [2000, 500, 4500]);
  assert.equal(cut.buckets.reduce((sum, b) => sum + ttc(b), 0), 7000);
});

test('rule 36 — a legacy frozen discount line (no options share) is taken whole over the lines it was granted on', () => {
  const frozen = lines.map((line) => (line.kind === 'stayDiscount' ? { kind: 'stayDiscount', vatClass: null, totalCents: -1000 } : line));
  assert.equal(ttc(at(cutReceipt(entry(140), { regime: REGIME, saleLines: frozen }), 'insurancePremium', 0)), 4000);
});

test('rule 36 — a stay without insurance line cuts as before; a discount alone spreads over its lines in proportion, so their relative weights do not move', () => {
  const plain = [{ kind: 'option', vatClass: 'options', totalCents: 6000 }, { kind: 'option', vatClass: 'options', totalCents: 4000 }];
  assert.deepEqual(cutReceipt(entry(100), { regime: REGIME, saleLines: plain }).buckets.map(ttc), [10000]);
  const discounted = cutReceipt(entry(90), { regime: REGIME, saleLines: [...plain, { kind: 'stayDiscount', vatClass: null, totalCents: -1000 }] });
  assert.deepEqual(discounted.buckets.map(ttc), [9000]);
});
