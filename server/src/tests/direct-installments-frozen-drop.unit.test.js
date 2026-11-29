// specs/payments/direct-installments.md rules 8, 56, 71 — loop r4 R4-1 (Adrien, 2026-11-29): on a plan with an installment paid, a price drop
// is absorbed by the unpaid floating installments, as a rise is; only what they cannot give stays as the gap.
const test = require('node:test');
const assert = require('node:assert/strict');

const plan = require('../utils/installmentPlan');
const { ensureInstallmentLink } = require('../utils/paymentRequestService');
const { createHarness, call, TODAY } = require('./directInstallmentsFixtures');

const row = (number, amountCents, extra = {}) => ({ number, amountCents, paid: 0, amountEdited: 0, dueDate: '2027-01-01', ...extra }); // date-literal-ok: pure rule input
const amountsOf = (result) => [...result.amounts.values()];

test('rule 71 — the #22306 shape: 2 paid, one unpaid, a 80 € drop lowers the last, no gap', () => {
  const rows = [row(1, 60300, { paid: 1 }), row(2, 60300, { paid: 1 }), row(3, 62820)];
  const result = plan.rebalance({ installments: rows, targetCents: 175420 });
  assert.deepEqual(amountsOf(result), [60300, 60300, 54820]);
  assert.equal(result.gapCents, 0);
  assert.equal(result.frozen, true);
});

test('rule 71 — a drop is spread over the unpaid floating installments like a rise; a floor sends the rest to the last first', () => {
  const rows = [row(1, 10000, { paid: 1 }), row(2, 10000), row(3, 5000)];
  assert.deepEqual(amountsOf(plan.rebalance({ installments: rows, targetCents: 23000 })), [10000, 9000, 4000]);
  const deeper = plan.rebalance({ installments: rows, targetCents: 12000 });
  assert.deepEqual(amountsOf(deeper), [10000, 1900, 100]);
  assert.equal(deeper.gapCents, 0);
});

test('rule 71 — R5-8: a drop then the equal rise restores the instalments exactly, nothing is stamped as added', () => {
  const rows = [row(1, 30000, { paid: 1 }), row(2, 30000), row(3, 30000), row(4, 30000)];
  const dropped = plan.rebalance({ installments: rows, targetCents: 120000 - 20000 });
  assert.equal(dropped.gapCents, 0);
  const back = plan.rebalance({ installments: rows.map((r) => ({ ...r, amountCents: dropped.amounts.get(r.number) })), targetCents: 120000 });
  assert.deepEqual(amountsOf(back), [30000, 30000, 30000, 30000]);
});

test('rule 71 — R5-8: the even share of a drop that one row cannot give comes from the others, last first', () => {
  const rows = [row(1, 10000, { paid: 1 }), row(2, 10000), row(3, 150), row(4, 10000)];
  const result = plan.rebalance({ installments: rows, targetCents: 30150 - 9000 });
  assert.equal(amountsOf(result).reduce((a, b) => a + b, 0), 21150);
  assert.ok(amountsOf(result).every((c) => c >= 100));
  assert.equal(result.gapCents, 0);
});

test('rule 71 — a drop larger than the unpaid rows leaves each at 1 €, the rest is the gap', () => {
  const rows = [row(1, 10000, { paid: 1 }), row(2, 10000), row(3, 5000)];
  const result = plan.rebalance({ installments: rows, targetCents: 9000 });
  assert.deepEqual(amountsOf(result), [10000, 100, 100]);
  assert.equal(result.gapCents, 1200);
});

test('rule 71 — a pinned unpaid installment is never lowered', () => {
  const rows = [row(1, 10000, { paid: 1 }), row(2, 10000, { amountEdited: 1 }), row(3, 5000)];
  const result = plan.rebalance({ installments: rows, targetCents: 20000 });
  assert.deepEqual(amountsOf(result), [10000, 10000, 100]);
  assert.equal(result.gapCents, 100);
});

test('rule 56 — a closed plan (nothing floating) keeps its amounts on a drop: the gap', () => {
  const rows = [row(1, 30000, { paid: 1, amountEdited: 1 }), row(2, 30000, { amountEdited: 1 }), row(3, 30000, { amountEdited: 1 })];
  const result = plan.rebalance({ installments: rows, targetCents: 85000 });
  assert.deepEqual(amountsOf(result), [30000, 30000, 30000]);
  assert.equal(result.gapCents, 5000);
});

test('rule 71 — end to end: the drop lowers the stored unpaid installment, the plan shows no gap, the open link is retired', async () => {
  const h = createHarness();
  await call(h.controller.put, { params: { id: h.reservationId }, body: { count: 3 } });
  h.controller.syncAfterSave(h.reservationId, { preArrivalAmount: 1091.5 });
  const provider = {
    id: 'qonto', async createLink() { return { id: 'ql_1', url: 'https://pay.example/1', status: 'open' }; },
    async getPayment() { return { paid: false }; }, async getLinkStatus() { return 'open'; }, async cancelLink() {},
  };
  const deps = {
    database: h.db, paymentLinksModel: h.paymentLinksModel, installmentsModel: h.installmentsModel, provider,
    deactivateLinks: async (links) => h.state.deactivated.push(...links),
  };
  const [first, , third] = h.installmentsModel.listFor(h.reservationId);
  await call(h.controller.markPaid, { params: { id: h.reservationId, installmentId: first.id }, body: { paidDate: TODAY, method: 'cash' } });
  const link = await ensureInstallmentLink(deps, h.reservationId, third.id);

  h.controller.syncAfterSave(h.reservationId, { preArrivalAmount: 1011.5 });
  await h.controller.retireChangedLinks(h.reservationId);
  const rows = h.installmentsModel.listFor(h.reservationId);
  assert.deepEqual(rows.map((r) => r.amountCents), [36400, 36400 - 4000, 36350 - 4000]);
  const payload = h.controller.planFor(h.reservationId);
  assert.equal(payload.gap, 0);
  assert.equal(payload.remaining, 364 + 283.5);
  assert.equal(h.paymentLinksModel.findById(link.id).status, 'cancelled', 'rule 17: the link billing the old amount is abandoned');
});

test('rule 17 — a retired link paid at its old amount re-spreads the others: their links are retired too', async () => {
  const { recordInstallmentPayment } = require('../utils/installmentPayment');
  const h = createHarness();
  await call(h.controller.put, { params: { id: h.reservationId }, body: { count: 3 } });
  h.controller.syncAfterSave(h.reservationId, { preArrivalAmount: 1091.5 });
  let n = 0;
  const provider = {
    id: 'qonto', async createLink() { n += 1; return { id: `ql_${n}`, url: `https://pay.example/${n}`, status: 'open' }; },
    async getPayment() { return { paid: false }; }, async getLinkStatus() { return 'open'; }, async cancelLink() {},
  };
  const deps = {
    database: h.db, paymentLinksModel: h.paymentLinksModel, installmentsModel: h.installmentsModel, provider,
    deactivateLinks: async (links) => h.state.deactivated.push(...links),
  };
  const [first, second, third] = h.installmentsModel.listFor(h.reservationId);
  await call(h.controller.markPaid, { params: { id: h.reservationId, installmentId: first.id }, body: { paidDate: TODAY, method: 'cash' } });
  const linkTwo = await ensureInstallmentLink(deps, h.reservationId, second.id);
  const linkThree = await ensureInstallmentLink(deps, h.reservationId, third.id);

  h.controller.syncAfterSave(h.reservationId, { preArrivalAmount: 1011.5 });
  await h.controller.retireChangedLinks(h.reservationId);
  assert.equal(h.paymentLinksModel.findById(linkThree.id).status, 'cancelled');
  assert.equal(h.paymentLinksModel.findById(linkTwo.id).status, 'cancelled', 'the drop moved both unpaid rows');
  const freshTwo = await ensureInstallmentLink(deps, h.reservationId, second.id);
  const freshThree = await ensureInstallmentLink(deps, h.reservationId, third.id);
  assert.equal(h.paymentLinksModel.findById(freshTwo.id).status, 'open');
  assert.ok(freshThree.id);

  recordInstallmentPayment({ db: h.db }, { installmentId: third.id, paidDate: TODAY, method: 'qonto', amountCents: third.amountCents });
  const rows = h.installmentsModel.listFor(h.reservationId);
  assert.equal(rows[1].amountCents, 36400 - 8000, 'the paid-at-old-amount row is pinned, the other absorbs the drop');
  const stale = h.paymentLinksModel.findById(freshTwo.id);
  assert.equal(stale.status, 'cancelled', 'the link billing 364 € no longer matches its row');
  assert.ok(stale.remoteCancelPendingAt, 'the poll deactivates it at the provider');
});
