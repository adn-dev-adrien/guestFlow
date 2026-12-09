// specs/accounting/reconciliation-link-any-fiche.md rule 8 — a bank credit and a Mollie credit paying one row in the same batch are
// judged together, whatever the order of the pairs: the preview reads what the write does. Fictional data, dates relative to today.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { db, USER, dayAt, build, reset, row, addReservation, credit } = require('./reconciliationFixture');
const { mollieCredit } = require('./mollieFixture');

test.beforeEach(() => { reset(); db.prepare('DELETE FROM reservation_installments WHERE reservationId >= 100').run(); });

const REF = 'REF T19274230.2611.01';
// One Mollie payment of 14 EUR gross: 11,20 EUR now, 2,80 EUR held; `fee` is what Mollie kept of the credit.
const run = (order, fee, bankCents) => {
  createSettlementsModel(db).store(
    { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: 1120 - fee, costsCents: fee, reserveHeldCents: 280, reserveReleasedCents: 0, source: 'balance' },
    [{ id: 'tr_abc', kind: 'immediate', amountCents: 1120 - fee, grossCents: 1400, reserveCents: 280, feeCents: fee, paidAt: `${dayAt(-104)}T10:00:00Z`, description: 'x', splitId: null }]);
  const id = addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 1000, balanceDueDate: dayAt(-101), startDate: dayAt(-153), endDate: dayAt(-150) });
  const ctx = build({ startDate: dayAt(-140) });
  ctx.transactions.upsertMany([mollieCredit('m1', 1120 - fee, 100, { reference: REF }), credit('b1', bankCents, { settledAt: `${dayAt(-100)}T10:00:00Z` })], { bankAccountId: 'acc-1' });
  const pairs = [{ transactionId: 'b1', reservationId: id, ledgerKey: 'balance', amountCents: bankCents }, { transactionId: 'm1', reservationId: id, ledgerKey: 'balance', amountCents: 1120 - fee }];
  const list = order === 'bank-first' ? pairs : pairs.slice().reverse();
  return { ctx, id, list };
};

for (const order of ['bank-first', 'mollie-first']) for (const fee of [0, 35]) {
  test(`rule 8 — ${order}, fee ${fee}: a bank credit and a Mollie credit covering the row read covered and mark it perçue`, () => {
    const { ctx, id, list } = run(order, fee, 98600);
    const pv = ctx.controller.previewAllocation({ pairs: list });
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    assert.ok(pv.body.receipts.length >= 2);
    pv.body.receipts.forEach((r) => assert.equal(r.statusLabel, 'couvert', `${r.key}: ${r.statusLabel}`));
    assert.equal(ctx.controller.linkBatch({ pairs: list, user: USER }).status, 201);
    assert.equal(Number(row(id).balancePaid), 1);
  });
  test(`rule 8 — ${order}, fee ${fee}: a bank credit and a Mollie credit falling short never read covered and leave the row due`, () => {
    const { ctx, id, list } = run(order, fee, 90000);
    const pv = ctx.controller.previewAllocation({ pairs: list });
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    assert.ok(pv.body.receipts.length >= 2);
    pv.body.receipts.forEach((r) => assert.notEqual(r.statusLabel, 'couvert', `${r.key}: ${r.statusLabel}`));
    assert.equal(ctx.controller.linkBatch({ pairs: list, user: USER }).status, 201);
    assert.equal(Number(row(id).balancePaid), 0);
  });
}
