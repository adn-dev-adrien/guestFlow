// specs/payments/cancellation-insurance.md rule 36 (loop dec3 insurance-8, round 2) — the premium of a processor-priced insurance is collected for the insurer:
// like the tourist tax it is no revenue for any reader of the journal (VAT return, revenue by account, VAT check, the sales connector's roles).
// Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PATH = ':memory:';
const { ventilate, vatReturn, vatCheck } = require('../synthesis');
const { csvJournal } = require('../accountingExport');
const { cutReceipt } = require('../../../domains/finance/utils/accounting/receiptLineCut');
const accountPlan = require('../accountPlan');

const bucket = (name, ttc) => ({ name, ht: Math.round((ttc / 1.1) * 100) / 100, vat: Math.round((ttc - ttc / 1.1) * 100) / 100, ratePercent: 10 });
// date-literal-ok: fixed receipt date of a pure synthesis
const entry = () => ({ reservationId: 1, kind: 'balance', paidDate: '2026-12-03', client: { firstName: 'Anna', lastName: 'Lima' }, platform: 'direct', finalPrice: 145,
  encaissementTtc: 145, encaissementNetTtc: 145, taxTtc: 0, fraction: 1, buckets: [bucket('options', 145)], commission: null });
const lines = [
  { kind: 'option', vatClass: 'options', totalCents: 8000 },
  { kind: 'option', vatClass: 'options', totalCents: 6500, insurancePremiumCents: 5000, insuranceMarginVatRate: 20 },
];
const cut = () => cutReceipt(entry(), { regime: { regime: 'subject', rate: 10 }, saleLines: lines });

test('rule 36 — the VAT return counts no premium: no 0 % row, the base is the revenue only', () => {
  const items = ventilate([cut()]);
  const vat = vatReturn(items);
  assert.deepEqual(vat.byRate.filter((r) => r.rate === 0), []);
  assert.equal(vat.totals.base, 145 - 50 - vat.totals.vat);
  assert.equal(vatCheck(items).status, 'ok');
});

test('rule 36 — the revenue-by-account table does not list the premium account', () => {
  const vat = vatReturn(ventilate([cut()]));
  assert.equal(vat.byAccount.some((a) => String(a.account || a.compte).startsWith('4672')), false);
});

test('rule 36 — the sales connector tags the premium row with its own role, not revenue', () => {
  const roles = csvJournal.entryVentilation(cut(), accountPlan.PLAN_DEFAULTS).map((l) => l.role);
  assert.ok(roles.includes('insurancePremium'));
  assert.equal(roles.filter((r) => r === 'revenue').length, 2);
});
