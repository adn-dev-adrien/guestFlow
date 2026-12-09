// specs/accounting/reconciliation-link-any-fiche.md rule 8 (judged together across batches) and rule 8bis — a row paid by a Mollie
// payment AND a bank credit linked in two batches: the second link completes it, whichever came first, and « Défaire » of ANY credit
// that took part takes the mark back. Fictional data, dates relative to today.
const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../../sdk');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { db, USER, dayAt, build, reset, row, addReservation, credit } = require('./reconciliationFixture');
const { mollieCredit } = require('./mollieFixture');

test.beforeEach(() => { reset(); db.prepare('DELETE FROM reservation_installments WHERE reservationId >= 100').run(); });

const REF = 'REF T19274230.2611.01';
const IN = { due: dayAt(-21), startDate: dayAt(-23), endDate: dayAt(-20) };
const OUT = { due: dayAt(-101), startDate: dayAt(-153), endDate: dayAt(-150) };
const FLAG = { deposit: 'depositPaid', balance: 'balancePaid', complement: 'complementPaid', endOfStayComplement: 'endOfStayComplementPaid' };
const BUCKETS = {
  deposit: (d) => ({ ledgerKey: 'deposit', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 1000, balanceAmount: 0, depositDueDate: d.due, startDate: d.startDate, endDate: d.endDate }) }),
  balance: (d) => ({ ledgerKey: 'balance', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 1000, balanceDueDate: d.due, startDate: d.startDate, endDate: d.endDate }) }),
  complement: (d) => ({ ledgerKey: 'complement', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 0, complementAmount: 1000, startDate: d.startDate, endDate: d.endDate }) }),
  endOfStayComplement: (d) => ({ ledgerKey: 'endOfStayComplement', id: addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 0, endOfStayComplementAmount: 1000, startDate: d.startDate, endDate: d.endDate }) }),
  installment: (d) => {
    const id = addReservation({ clientId: 2, finalPrice: 1000, depositAmount: 0, balanceAmount: 0, startDate: d.startDate, endDate: d.endDate });
    sdk.coreModule('installmentsModel').buildModel(db).replacePlan(id, [{ number: 1, dueDate: d.due, amountCents: 100000 }], 100000);
    return { ledgerKey: 'installment-1', id };
  },
};
const isPaid = (bucket, id, ledgerKey) => (bucket === 'installment'
  ? Number(db.prepare('SELECT paid FROM reservation_installments WHERE reservationId = ? AND number = 1').get(id).paid) === 1
  : Number(row(id)[FLAG[ledgerKey]]) === 1);
const itemsOf = (controller, id) => ['todo', 'done', 'waiting'].flatMap((view) => controller.list({ view }).body.items).filter((i) => i.reservation.id === id);

// One Mollie payment of `gross` (reserve 20 %): the credit is the immediate share less the fee.
function setup({ bucket, where, fee, gross, bank }) {
  const reserve = Math.round(gross / 5);
  const mDays = where === 'in' ? 19 : 100;
  createSettlementsModel(db).store(
    { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: gross - reserve - fee, costsCents: fee, reserveHeldCents: reserve, reserveReleasedCents: 0, source: 'balance' },
    [{ id: 'tr_abc', kind: 'immediate', amountCents: gross - reserve - fee, grossCents: gross, reserveCents: reserve, feeCents: fee, paidAt: `${dayAt(where === 'in' ? -20 : -104)}T10:00:00Z`, description: 'x', splitId: null }]);
  const { id, ledgerKey } = BUCKETS[bucket](where === 'in' ? IN : OUT);
  const ctx = build({ startDate: dayAt(where === 'in' ? -60 : -140) });
  ctx.transactions.upsertMany([mollieCredit('m1', gross - reserve - fee, mDays, { reference: REF }), credit('b1', bank, { settledAt: `${dayAt(-mDays + 1)}T10:00:00Z` })], { bankAccountId: 'acc-1' });
  const reach = {
    receiptKeys: (tx, cents) => ctx.controller.previewAllocation({ transactionIds: [tx], receiptKeys: [`${id}|${ledgerKey}`] }),
    pairs: (tx, cents) => ctx.controller.previewAllocation({ pairs: [{ transactionId: tx, reservationId: id, ledgerKey, amountCents: cents }] }),
    fifo: (tx, cents) => ctx.controller.previewAllocation({ reservationId: id, transactionIds: [tx], ...(where === 'in' ? {} : { receiptKeys: [`${id}|${ledgerKey}`] }) }),
  };
  const link = (path, tx, cents) => {
    const pv = reach[path](tx, cents);
    assert.equal(pv.body.valid, true, JSON.stringify(pv.body.errors));
    const answer = ctx.controller.linkBatch({ pairs: pv.body.pairs, user: USER });
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    return { pv, answer };
  };
  return { ctx, id, ledgerKey, link, mollieCents: gross - reserve - fee };
}

for (const bucket of Object.keys(BUCKETS)) for (const where of ['in', 'out']) for (const fee of [0, 35]) for (const path of ['receiptKeys', 'pairs', 'fifo']) {
  const label = `${bucket}, ${where} of the period, fee ${fee}, ${path}`;
  test(`rule 8 — ${label}: a short Mollie payment, then the bank remainder in a second batch, completes the row (preview couvert)`, () => {
    const { id, ledgerKey, link, mollieCents } = setup({ bucket, where, fee, gross: 1400, bank: 98600 });
    link(path, 'm1', mollieCents);
    assert.equal(isPaid(bucket, id, ledgerKey), false);
    const { pv, answer } = link(path, 'b1', 98600);
    pv.body.receipts.forEach((r) => assert.equal(r.after, 'covered', `${r.key}: ${r.statusLabel}`));
    assert.equal(isPaid(bucket, id, ledgerKey), true, JSON.stringify(answer.body));
    assert.equal(answer.body.notWritten.length, 0);
  });
  test(`rule 8 — ${label}: a bank remainder 1 cent short in the second batch leaves the row due`, () => {
    const { id, ledgerKey, link, mollieCents } = setup({ bucket, where, fee, gross: 1400, bank: 98599 });
    link(path, 'm1', mollieCents);
    const { pv } = link(path, 'b1', 98599);
    pv.body.receipts.forEach((r) => assert.notEqual(r.after, 'covered', `${r.key}: ${r.statusLabel}`));
    assert.equal(isPaid(bucket, id, ledgerKey), false);
  });
}

// « Défaire » of either credit after a combined completion, in both orders.
for (const bucket of ['balance', 'deposit', 'installment']) for (const where of ['in', 'out']) for (const first of ['m1', 'b1']) for (const undone of ['m1', 'b1']) {
  test(`rule 8bis — ${bucket}, ${where} of the period, ${first} linked first, « Défaire » of ${undone}: the row is due again with its remainder expected`, () => {
    const { ctx, id, ledgerKey, link, mollieCents } = setup({ bucket, where, fee: 0, gross: 50000, bank: 50000 });
    const second = first === 'm1' ? 'b1' : 'm1';
    const cents = { m1: mollieCents, b1: 50000 };
    link('pairs', first, cents[first]);
    link('pairs', second, cents[second]);
    assert.equal(isPaid(bucket, id, ledgerKey), true);
    const answer = ctx.controller.undo({ transactionId: undone, user: USER });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.restored.length, 1, JSON.stringify(answer.body));
    assert.equal(isPaid(bucket, id, ledgerKey), false, 'the mark is taken back');
    const stays = itemsOf(ctx.controller, id);
    console.log('DBG', bucket, where, first, undone, JSON.stringify(stays.map((i) => [i.key.split('|')[1], i.state, i.expectedCents, i.isGap])));
    assert.ok(stays.some((i) => i.key === `${id}|${ledgerKey}` && i.state !== 'reconciled' && i.expectedCents > 0),
      `the remainder stays expected: ${JSON.stringify(stays.map((i) => [i.key, i.state, i.expectedCents, i.isGap]))}`);
    // The credit left linked is still linked, the one taken back is free again, and linking it again completes the row once more.
    link('pairs', undone, cents[undone]);
    assert.equal(isPaid(bucket, id, ledgerKey), true);
  });
}
