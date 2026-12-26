/**
 * specs/accounting/accountant-accounting-export.md rule 43
 * specs/payments/cancellation-insurance.md rule 36 (loop dec3 insurance-8) — the books of a processor-priced insurance line: the insurer's premium is collected
 * for the insurer (an exempt part, a third-party account through the plan's role, never revenue), the margin is revenue at its own rate. The receipt balances to the
 * cent, the guest's payment does not move, a stay without a split books as before. Fictional data only.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { cutReceipt } = require('../domains/finance/utils/accounting/receiptLineCut');
const { skipWithout } = require('../plugins/sdk/testing');
const { create: createJournalLines } = require('../domains/finance/utils/accounting/journalLines');

const NEEDS_PLAN = { skip: skipWithout(['accounting-export']) };
const accountPlan = () => require('../plugins/accounting-export/accountPlan');

const REGIME = { regime: 'subject', rate: 10 };
const cents = (euros) => Math.round(euros * 100);
const bucket = (name, ttc) => ({ name, ht: Math.round((ttc / 1.1) * 100) / 100, vat: Math.round((ttc - ttc / 1.1) * 100) / 100, ratePercent: 10 });

// 80 € of cleaning (options, 10 %) + the 65 € insurance line: 50 € premium + 15 € margin at 20 %.
const entry = () => ({ kind: 'balance', encaissementTtc: 145, taxTtc: 0, fraction: 1, buckets: [bucket('options', 145)], commission: null });
const lines = [
  { kind: 'option', vatClass: 'options', totalCents: 8000 },
  { kind: 'option', vatClass: 'options', totalCents: 6500, insurancePremiumCents: 5000, insuranceMarginVatRate: 20 },
];

function journal(cut, plan) {
  const { entryLines, accountOf } = createJournalLines({ accountPlan: accountPlan() });
  return entryLines(cut).map((l) => ({ ...l, account: accountOf(l, 'CDURAND', plan) }));
}

test('rule 36 — the receipt cuts the premium out of the revenue: exempt, its own bucket; the margin at its rate', NEEDS_PLAN, () => {
  const cut = cutReceipt(entry(), { regime: REGIME, saleLines: lines });
  const at = (name, rate) => cut.buckets.find((b) => b.name === name && b.ratePercent === rate);
  assert.deepEqual([at('insurancePremium', 0).ht, at('insurancePremium', 0).vat], [50, 0]);
  assert.deepEqual([at('options', 20).ht, at('options', 20).vat], [12.5, 2.5]);
  assert.equal(cut.buckets.reduce((sum, b) => sum + cents(b.ht) + cents(b.vat), 0), cents(145));
});

test('rule 36 — the journal books the premium on the third-party account, balanced to the cent', NEEDS_PLAN, () => {
  const rows = journal(cutReceipt(entry(), { regime: REGIME, saleLines: lines }));
  const premium = rows.find((r) => r.role === 'revenue:insurancePremium');
  assert.deepEqual([premium.side, premium.amountCents, premium.account], ['credit', 5000, accountPlan().PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM]);
  assert.notEqual(premium.account, accountPlan().REVENUE_ACCOUNTS.COMPLEMENTARY);
  const sum = (side) => rows.filter((r) => r.side === side).reduce((s, r) => s + r.amountCents, 0);
  assert.equal(sum('debit'), sum('credit'));
  assert.equal(sum('debit'), cents(145));
});

test('rule 36 — the premium account is a role of the plan: the accountant\'s number replaces the default', NEEDS_PLAN, () => {
  const { planMapper } = accountPlan();
  const mapped = planMapper({ insurancePremiumAccount: '467200' }).account(accountPlan().PASS_THROUGH_ACCOUNTS.INSURANCE_PREMIUM);
  assert.equal(mapped, '467200');
});

test('rule 36 — a stay without a split books as before (one options bucket)', NEEDS_PLAN, () => {
  const cut = cutReceipt(entry(), { regime: REGIME, saleLines: [{ kind: 'option', vatClass: 'options', totalCents: 14500 }] });
  assert.deepEqual(cut.buckets.map((b) => [b.name, b.ratePercent]), [['options', 10]]);
});

test('rule 36 — under a franchise regime nothing carries VAT, the premium still goes to its account', NEEDS_PLAN, () => {
  const cut = cutReceipt(entry(), { regime: { regime: 'not_subject', rate: 0 }, saleLines: lines });
  assert.ok(cut.buckets.every((b) => b.vat === 0 && b.ratePercent === 0));
  assert.equal(cut.buckets.find((b) => b.name === 'insurancePremium').ht, 50);
});
