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

test('rule 36 — a frozen line without options share weighs the options whole (an absent share is 0)', () => {
  const frozen = lines.map((line) => (line.kind === 'stayDiscount' ? { kind: 'stayDiscount', vatClass: null, totalCents: -1000 } : line));
  const cut = cutReceipt(entry(140), { regime: REGIME, saleLines: frozen });
  assert.deepEqual([ttc(at(cut, 'insurancePremium', 0)), ttc(at(cut, 'options', 20)), ttc(at(cut, 'options', 10))], [3733, 933, 9334]);
});

test('rule 36 — a discount on the resources only (share 0, frozen or live) leaves the options at their amounts', () => {
  const lines2 = [...lines.slice(0, 2), { kind: 'resource', vatClass: 'resources', totalCents: 10000 }, { kind: 'stayDiscount', vatClass: null, totalCents: -1000, optionsShareCents: 0 }];
  const e = { kind: 'balance', encaissementTtc: 240, taxTtc: 0, fraction: 1, buckets: [bucket('options', 150), bucket('resources', 90)], commission: null };
  const cut = cutReceipt(e, { regime: REGIME, saleLines: lines2 });
  assert.deepEqual([ttc(at(cut, 'insurancePremium', 0)), ttc(at(cut, 'options', 20)), ttc(at(cut, 'options', 10)), ttc(at(cut, 'resources', 10))], [4000, 1000, 10000, 9000]);
});

test('rule 36 — the freeze keeps an options share of 0 (the field is not dropped)', () => {
  const { freezeStay } = require('../domains/finance/utils/receiptLineSplits');
  const model = require('../domains/finance/models/receiptLineSplitsModel');
  const saved = { storedByDay: model.storedByDay, writeStatement: model.writeStatement };
  const written = [];
  model.storedByDay = () => new Map();
  model.writeStatement = () => ({ run: (id, day, json) => { written.push(json); return { changes: 1 }; } });
  try {
    // date-literal-ok: frozen stay fixture, nothing compares it with today
    freezeStay({}, { id: 1, readsSaleLines: 1 }, ['2026-01-01'], { today: '2026-01-02', linesOf: () => [{ kind: 'stayDiscount', vatClass: null, totalCents: -1000, optionsShareCents: 0 }] });
  } finally { Object.assign(model, saved); }
  assert.equal(JSON.parse(written[0])[0].optionsShareCents, 0);
});

test('rule 36 — a stay without a split insurance line cuts exactly as before the split (pinned to the parent commit figures)', () => {
  const multi = [
    { kind: 'option', vatClass: 'drinks', totalCents: 33079 }, { kind: 'option', vatClass: 'options', totalCents: 28500 }, { kind: 'option', vatClass: 'catering', totalCents: 1000 },
    { kind: 'stayDiscount', vatClass: null, totalCents: -11092, optionsShareCents: 11092 },
  ];
  const net = 33079 + 28500 + 1000 - 11092;
  const one = (pay) => cutReceipt({ ...entry(pay / 100), buckets: [bucket('options', net / 100)] }, { regime: REGIME, saleLines: multi }).buckets.map((b) => [b.ht, b.vat]);
  assert.deepEqual(one(1775), [[16.13, 1.62]]);
  assert.deepEqual(one(2419), [[22, 2.19]]);
});
