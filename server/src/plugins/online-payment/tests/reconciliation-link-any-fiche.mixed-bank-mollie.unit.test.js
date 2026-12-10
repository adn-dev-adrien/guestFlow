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
const OUT = { balanceDueDate: dayAt(-101), startDate: dayAt(-153), endDate: dayAt(-150) };
// A balance due inside the period: the row is an open receipt of the period itself.
const IN = { balanceDueDate: dayAt(-21), startDate: dayAt(-23), endDate: dayAt(-20) };
const run = (order, fee, bankCents, where = 'out') => {
  const dates = where === 'in' ? IN : OUT;
  const mDays = where === 'in' ? 19 : 100;
  createSettlementsModel(db).store(
    { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: 1120 - fee, costsCents: fee, reserveHeldCents: 280, reserveReleasedCents: 0, source: 'balance' },
    [{ id: 'tr_abc', kind: 'immediate', amountCents: 1120 - fee, grossCents: 1400, reserveCents: 280, feeCents: fee, paidAt: `${dayAt(where === 'in' ? -20 : -104)}T10:00:00Z`, description: 'x', splitId: null }]);
  const id = addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 1000, ...dates });
  const ctx = build({ startDate: dayAt(where === 'in' ? -60 : -140) });
  ctx.transactions.upsertMany([mollieCredit('m1', 1120 - fee, mDays, { reference: REF }), credit('b1', bankCents, { settledAt: `${dayAt(-mDays)}T10:00:00Z` })], { bankAccountId: 'acc-1' });
  const pairs = [{ transactionId: 'b1', reservationId: id, ledgerKey: 'balance', amountCents: bankCents }, { transactionId: 'm1', reservationId: id, ledgerKey: 'balance', amountCents: 1120 - fee }];
  const list = order === 'bank-first' ? pairs : pairs.slice().reverse();
  return { ctx, id, list };
};

for (const where of ['out', 'in']) for (const order of ['bank-first', 'mollie-first']) for (const fee of [0, 35]) {
  test(`rule 8 — ${where} of period, ${order}, fee ${fee}: a bank credit and a Mollie credit covering the row read covered and mark it perçue`, () => {
    const { ctx, id, list } = run(order, fee, 98600, where);
    const pv = ctx.controller.previewAllocation({ pairs: list });
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    assert.ok(pv.body.receipts.length >= 2);
    pv.body.receipts.forEach((r) => assert.equal(r.statusLabel, 'couvert', `${r.key}: ${r.statusLabel}`));
    assert.equal(ctx.controller.linkBatch({ pairs: list, user: USER }).status, 201);
    assert.equal(Number(row(id).balancePaid), 1);
  });
  test(`rule 8 — ${where} of period, ${order}, fee ${fee}: a bank credit and a Mollie credit falling short never read covered and leave the row due`, () => {
    const { ctx, id, list } = run(order, fee, 90000, where);
    const pv = ctx.controller.previewAllocation({ pairs: list });
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    assert.ok(pv.body.receipts.length >= 2);
    pv.body.receipts.forEach((r) => assert.notEqual(r.statusLabel, 'couvert', `${r.key}: ${r.statusLabel}`));
    const immediate = pv.body.receipts.find((r) => String(r.key).endsWith('#immediat'));
    assert.ok(immediate && /97,20/.test(JSON.stringify(immediate)), `#immediat need: ${JSON.stringify(immediate)}`);
    assert.equal(ctx.controller.linkBatch({ pairs: list, user: USER }).status, 201);
    assert.equal(Number(row(id).balancePaid), 0);
  });
}

// The fiche-side FIFO ticks both credits of an in-period row: the preview and the write agree.
for (const fee of [0, 35]) for (const [bank, covered] of [[98600, true], [90000, false]]) {
  test(`rule 8 — fiche-side FIFO, in period, fee ${fee}, bank ${bank}: the preview reads what the write does`, () => {
    const { ctx, id } = run('bank-first', fee, bank, 'in');
    const pv = ctx.controller.previewAllocation({ reservationId: id, transactionIds: ['b1', 'm1'] });
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    pv.body.receipts.forEach((r) => (covered ? assert.equal(r.statusLabel, 'couvert', `${r.key}: ${r.statusLabel}`) : assert.notEqual(r.statusLabel, 'couvert', `${r.key}: ${r.statusLabel}`)));
    assert.equal(ctx.controller.linkBatch({ pairs: pv.body.pairs, user: USER }).status, 201);
    assert.equal(Number(row(id).balancePaid), covered ? 1 : 0);
  });
}

// Two Mollie credits on one row, one with no matching payment, posted BEFORE the one that records its payment: the preview counts the
// unmatched credit's line like the write does (rule 8, loop-dec2 reconciliation-c2).
for (const where of ['in', 'out']) for (const [m2Cents, covered] of [[98600, true], [90000, false]]) for (const [label, order] of [['unmatched first', ['m2', 'm1']], ['matching first', ['m1', 'm2']]]) {
  test(`rule 8 — ${where} of period, two Mollie credits (${label}, the other ${m2Cents}): the preview reads what the write does`, () => {
    const mDays = where === 'in' ? 19 : 100;
    createSettlementsModel(db).store(
      { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: 1120, costsCents: 0, reserveHeldCents: 280, reserveReleasedCents: 0, source: 'balance' },
      [{ id: 'tr_abc', kind: 'immediate', amountCents: 1120, grossCents: 1400, reserveCents: 280, feeCents: 0, paidAt: `${dayAt(where === 'in' ? -20 : -104)}T10:00:00Z`, description: 'x', splitId: null }]);
    const id = addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 1000, ...(where === 'in' ? IN : OUT) });
    const ctx = build({ startDate: dayAt(where === 'in' ? -60 : -140) });
    ctx.transactions.upsertMany([mollieCredit('m1', 1120, mDays, { reference: REF }), mollieCredit('m2', m2Cents, mDays - 1, { reference: 'REF T99999999.2611.01' })], { bankAccountId: 'acc-1' });
    const cents = { m1: 1120, m2: m2Cents };
    const pairs = order.map((tx) => ({ transactionId: tx, reservationId: id, ledgerKey: 'balance', amountCents: cents[tx] }));
    const pv = ctx.controller.previewAllocation({ pairs });
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    pv.body.receipts.forEach((r) => (covered ? assert.equal(r.after, 'covered', `${r.key}: ${r.statusLabel}`) : assert.notEqual(r.after, 'covered', `${r.key}: ${r.statusLabel}`)));
    assert.equal(ctx.controller.linkBatch({ pairs: pv.body.pairs, user: USER }).status, 201);
    assert.equal(Number(row(id).balancePaid), covered ? 1 : 0);
  });
}
