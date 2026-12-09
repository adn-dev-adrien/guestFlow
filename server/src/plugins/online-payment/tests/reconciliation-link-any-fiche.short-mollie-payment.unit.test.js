// specs/accounting/reconciliation-link-any-fiche.md rule 8 (amended) — a Mollie payment smaller than the row it is linked to never
// completes it: the row stays due and its remainder stays expected. Fictional data, dates relative to today.
const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('../../sdk');
const { createSettlementsModel } = require('../reconciliation/mollieSettlements');
const { db, USER, dayAt, build, reset, row, addReservation } = require('./reconciliationFixture');
const { mollieCredit } = require('./mollieFixture');

test.beforeEach(() => { reset(); db.prepare('DELETE FROM reservation_installments WHERE reservationId >= 100').run(); });

const START = dayAt(-140);
const REF = 'REF T19274230.2611.01';
// One Mollie payment of 14 EUR gross: 11,20 EUR now, 2,80 EUR held.
// `fee` is what Mollie kept from the credit: the bank line is 11,20 EUR less the fee.
const settle = (fee = 0) => createSettlementsModel(db).store(
  { id: 'stl_1', reference: '19274230.2611.01', settledAt: null, amountCents: 1120 - fee, costsCents: fee, reserveHeldCents: 280, reserveReleasedCents: 0, source: 'balance' },
  [{ id: 'tr_abc', kind: 'immediate', amountCents: 1120 - fee, grossCents: 1400, reserveCents: 280, feeCents: fee, paidAt: `${dayAt(-104)}T10:00:00Z`, description: 'x', splitId: null }]);
const setup = (fee = 0) => { const ctx = build({ startDate: START }); ctx.transactions.upsertMany([mollieCredit('m1', 1120 - fee, 100, { reference: REF })], { bankAccountId: 'acc-1' }); return ctx; };
const pair = (reservationId, ledgerKey, amountCents) => ({ transactionId: 'm1', reservationId, ledgerKey, amountCents });
const everyItem = (controller) => ['todo', 'done', 'waiting'].flatMap((view) => controller.list({ view }).body.items);

const FLAG = { deposit: 'depositPaid', balance: 'balancePaid', complement: 'complementPaid', endOfStayComplement: 'endOfStayComplementPaid' };
// Every payment bucket of BUCKET_FIELDS and an installment, due for `euros` (the stay is in the period, or long over).
const BUCKETS = {
  deposit: (euros, dates) => ({ ledgerKey: 'deposit', id: addReservation({ clientId: 2, finalPrice: euros, depositAmount: euros, balanceAmount: 0, depositDueDate: dayAt(-101), ...dates }) }),
  balance: (euros, dates) => ({ ledgerKey: 'balance', id: addReservation({ clientId: 2, finalPrice: euros, depositAmount: 0, balanceAmount: euros, balanceDueDate: dayAt(-101), ...dates }) }),
  complement: (euros, dates) => ({ ledgerKey: 'complement', id: addReservation({ clientId: 2, finalPrice: euros, depositAmount: 0, balanceAmount: 0, complementAmount: euros, ...dates }) }),
  endOfStayComplement: (euros, dates) => ({ ledgerKey: 'endOfStayComplement', id: addReservation({ clientId: 2, finalPrice: euros, depositAmount: 0, balanceAmount: 0, endOfStayComplementAmount: euros, ...dates }) }),
  installment: (euros, dates) => {
    const id = addReservation({ clientId: 2, finalPrice: euros, depositAmount: 0, balanceAmount: 0, ...dates });
    sdk.coreModule('installmentsModel').buildModel(db).replacePlan(id, [{ number: 1, dueDate: dayAt(-101), amountCents: euros * 100 }], euros * 100);
    return { ledgerKey: 'installment-1', id };
  },
};
const IN_PERIOD = { startDate: dayAt(-105), endDate: dayAt(-103) };
const OVER = { startDate: dayAt(-153), endDate: dayAt(-150) };
const isPaid = (bucket, id, ledgerKey) => (bucket === 'installment'
  ? Number(db.prepare('SELECT paid FROM reservation_installments WHERE reservationId = ? AND number = 1').get(id).paid) === 1
  : Number(row(id)[FLAG[ledgerKey]]) === 1);

// How each path reaches the link: the credit side with a ticked row (« Autres fiches » or an open receipt), the fiche side's
// first-in first-out, and a bare pair posted straight at the row.
const PATHS = {
  'credit side, ticked row': (ctl, id, key) => ctl.previewAllocation({ transactionIds: ['m1'], receiptKeys: [`${id}|${key}`] }),
  // Out of the period the fiche side ticks the row itself (no open receipt lists it).
  'fiche side, first in first out': (ctl, id, key, inPeriod) => ctl.previewAllocation({ reservationId: id, transactionIds: ['m1'], ...(inPeriod ? {} : { receiptKeys: [`${id}|${key}`] }) }),
  'a pair posted at the row': (ctl, id, key, inPeriod, fee) => ({ status: 200, body: { valid: true, pairs: [pair(id, key, 1120 - (fee || 0))], receipts: [] } }),
};

const FEES = [0, 35];
Object.keys(BUCKETS).forEach((bucket) => FEES.forEach((fee) => {
  [['in the period', IN_PERIOD, true], ['out of the period', OVER, false]].forEach(([where, dates, inPeriod]) => {
    Object.entries(PATHS).forEach(([pathName, reach]) => {
      test(`rule 8 — a 14 EUR Mollie payment (fee ${fee}) on a 1000 EUR ${bucket} ${where} (${pathName}) leaves it due, its remainder expected`, () => {
        settle(fee);
        const { id, ledgerKey } = BUCKETS[bucket](1000, dates);
        const { controller } = setup(fee);
        const preview = reach(controller, id, ledgerKey, inPeriod, fee);
        assert.equal(preview.body.valid, true, JSON.stringify(preview.body.errors));
        preview.body.receipts.forEach((r) => {
          assert.equal(r.after, 'partial', `${r.key} is never « couvert » by a short payment`);
          assert.notEqual(r.statusLabel, 'couvert');
        });
        const answer = controller.linkBatch({ pairs: preview.body.pairs, user: USER });
        assert.equal(answer.status, 201, JSON.stringify(answer.body));
        assert.equal(isPaid(bucket, id, ledgerKey), false, 'the row is not perçue');
        assert.deepEqual(answer.body.marked, []);
        const mine = everyItem(controller).filter((i) => i.reservation.id === id);
        const remainder = mine.find((i) => i.key === `${id}|${ledgerKey}`);
        assert.ok(remainder, `the row stays expected: ${JSON.stringify(mine.map((i) => [i.key, i.state]))}`);
        assert.equal(remainder.expectedCents, 100000 - 1400);
        assert.notEqual(remainder.state, 'reconciled');
        assert.equal(mine.find((i) => i.key === `${id}|${ledgerKey}#immediat`).state, 'reconciled');
        assert.equal(controller.undo({ transactionId: 'm1', user: USER }).status, 200);
      });
    });
  });

  test(`rule 8 — a 14 EUR Mollie payment (fee ${fee}) on a 14 EUR ${bucket} still completes it`, () => {
    settle(fee);
    const { id, ledgerKey } = BUCKETS[bucket](14, IN_PERIOD);
    const { controller } = setup(fee);
    const preview = controller.previewAllocation({ transactionIds: ['m1'], receiptKeys: [`${id}|${ledgerKey}`] });
    assert.equal(preview.body.valid, true);
    assert.deepEqual(preview.body.receipts.map((r) => r.after), ['covered']);
    assert.equal(controller.linkBatch({ pairs: preview.body.pairs, user: USER }).status, 201);
    assert.equal(isPaid(bucket, id, ledgerKey), true);
  });
}));
