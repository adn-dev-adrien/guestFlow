// specs/payments/cheque-planned-bank-date.md rules 6, 10 — the cheque of a SAS block pays what that SAS collected, and no more.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['accounting-export'])) return;
const {
  cheque, settlements, arrive, arrivalTotalCents, depart, opened, arrivingToday, row, stored, chequeCents, state, reconcile,
} = require('../../../tests/chequeSasExportFixture');

const atArrival = {
  card: { arrivalPaymentMode: 'card', complementSettled: true },
  cash: { arrivalPaymentMode: 'cash', complementSettled: true, complementPaidCash: true },
  cheque: { arrivalPaymentSplit: true, stayPaymentCheque: cheque, arrivalPaymentCheque: cheque },
  unpaid: { arrivalPaymentSplit: true, stayPaymentCheque: cheque, arrivalPaymentMode: 'defer', complementSettled: false },
};

for (const [mode, body] of Object.entries(atArrival)) {
  for (const cleaningCharged of [true, false]) {
    test(`arrival complement ${mode}, ${cleaningCharged ? 'with' : 'without'} a departure charge — the departure cheque is the recap's total`, () => {
      const id = arrivingToday();
      assert.equal(arrive(id, body).statusCode, 200);
      const before = chequeCents(id);
      const res = depart(id, { cleaningCharged, complementsCheque: cheque });
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      const added = chequeCents(id).slice(before.length).reduce((sum, [, cents]) => sum + cents, 0);
      assert.equal(added, Math.round(res.body.recap.grandTotal * 100));
      assert.equal(res.body.recap.grandTotal, (cleaningCharged ? 20 : 0) + (mode === 'unpaid' ? 30 : 0));
      // What the arrival collected keeps its method: internal cash stays off the books.
      assert.equal(row(id).complementPaidCash, mode === 'cash' ? 1 : 0);
    });
  }
}

test('a matched card payment of the check-in cannot become a cheque — 409, nothing written', () => {
  for (const key of ['group', 'complement']) {
    const id = arrivingToday();
    arrive(id, atArrival.card);
    reconcile(id, key);
    const before = state(id);
    const res = arrive(id, { stayPaymentCheque: cheque, arrivalPaymentCheque: cheque, arrivalPaymentSplit: false });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'SETTLEMENT_RECONCILED');
    assert.deepEqual(state(id), before);
  }
});

test('a matched card payment of the check-out cannot become a cheque', () => {
  const id = arrivingToday();
  arrive(id, atArrival.cheque);
  depart(id, { cleaningCharged: true, complementsSettled: true });
  reconcile(id, 'endOfStayComplement');
  const before = state(id);
  const res = depart(id, { cleaningCharged: true, complementsCheque: cheque });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.deepEqual(state(id), before);
});

test('check-out opened again, nothing selected — the cheque stays, and what it paid stays paid', () => {
  const id = arrivingToday();
  arrive(id, atArrival.unpaid);
  depart(id, { cleaningCharged: false, complementsCheque: cheque });
  const before = state(id);
  const res = depart(id, { cleaningCharged: false, complementsSettled: false });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(state(id), before);
});

test('reception reads no cheque of the stay payment', () => {
  const id = arrivingToday();
  arrive(id, { arrivalPaymentCheque: cheque });
  assert.equal(opened(id, 'arrival', 'reception').cheques.stay, null);
  assert.ok(opened(id, 'arrival', 'reception').cheques.arrival);
  assert.ok(opened(id, 'arrival').cheques.stay);
});

test('several methods turned into a cheque on a check-in opened again — the cheque replaces them', () => {
  const id = arrivingToday();
  const total = arrivalTotalCents(id);
  const first = arrive(id, {
    arrivalPaymentMode: 'split', arrivalPaymentSplit: false,
    arrivalPaymentTenders: [{ method: 'cash', amountCents: 10000 }, { method: 'card', amountCents: total - 10000 }],
  });
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  const res = arrive(id, { stayPaymentCheque: cheque, arrivalPaymentCheque: cheque, arrivalPaymentSplit: false });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.warning, null);
  assert.equal(settlements.listFor(id).every((s) => s.tenders.length === 1 && s.tenders[0].method === 'cheque'), true, JSON.stringify(stored(id)));
  assert.equal(chequeCents(id).reduce((sum, [, cents]) => sum + cents, 0), total);
});
