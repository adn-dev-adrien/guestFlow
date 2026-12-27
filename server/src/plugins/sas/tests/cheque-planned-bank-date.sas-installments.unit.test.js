// specs/payments/cheque-planned-bank-date.md rules 6, 10 — the installments collected at check-in by cheque are cheques like any other:
// recorded one line each with their planned date, pending, to deposit, and never rewritten by a new commit.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['accounting-export'])) return;
const {
  db, TODAY, MONTH, planned, cheque, arrive, arrivalTotalCents, opened, arrivingToday, stored, state, entriesOf, forgetDownloads,
} = require('../../../tests/chequeSasExportFixture');
const installments = require('../../../domains/payments/models/installmentsModel');
const plans = require('../../../domains/payments/controllers/installmentsController');
const pendingCheques = require('../../../domains/finance/models/pendingChequesModel');
const { connect } = require('../../../tests/chequePlannedBankDateFixture');

function withPlan() {
  const id = arrivingToday();
  const stayCents = arrivalTotalCents(id) - 3000;
  plans.createFromSchedule(id, [
    { number: 1, dueDate: planned, amountCents: 20000 }, { number: 2, dueDate: planned, amountCents: stayCents - 20000 },
  ], stayCents);
  return { id, stayCents };
}
const methods = (id) => installments.listFor(id).map((i) => [i.paid, i.paidMethod]);
const lines = (id) => stored(id).flatMap(([kind, , tenders]) => tenders.map(([method, cents, day]) => [kind, method, cents, day]));

for (const [label, body] of [
  ['one cheque for the single payment', { arrivalPaymentCheque: cheque, arrivalPaymentSplit: false, stayPaidCash: false }],
  ['« Régler séparément »', { arrivalPaymentSplit: true, stayPaymentCheque: cheque, arrivalPaymentCheque: cheque }],
]) {
  test(`installment plan, ${label} — each installment collected is a pending cheque`, () => {
    const { id, stayCents } = withPlan();
    const res = arrive(id, body);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.warning, null);
    assert.deepEqual(methods(id), [[1, 'cheque'], [1, 'cheque']]);
    assert.deepEqual(lines(id).sort(), [
      ['bucket', 'cheque', 3000, planned],
      ['installment', 'cheque', 20000, planned],
      ['installment', 'cheque', stayCents - 20000, planned],
    ].sort());
    assert.equal(opened(id, 'arrival').cheques.stay.amount, stayCents / 100);
    const pending = JSON.stringify(pendingCheques.pending(db));
    assert.ok(pending.includes(planned), pending);
  });
}

test('committing again, whatever it asks, leaves the installment cheques', () => {
  const { id } = withPlan();
  arrive(id, { arrivalPaymentCheque: cheque, arrivalPaymentSplit: false });
  const before = [state(id), methods(id)];
  for (const body of [
    { arrivalPaymentSplit: false },
    { arrivalPaymentMode: 'card', complementSettled: true, stayPaid: true, arrivalPaymentSplit: false },
    { arrivalPaymentMode: 'defer', complementSettled: false, stayPaid: false, arrivalPaymentSplit: false },
  ]) {
    assert.equal(arrive(id, body).statusCode, 200);
    assert.deepEqual([state(id), methods(id)], before, JSON.stringify(body));
  }
});

test('without a bank connection the installment cheques are booked once, at their planned day', () => {
  forgetDownloads();
  connect(false);
  const { id } = withPlan();
  const total = arrivalTotalCents(id);
  arrive(id, { arrivalPaymentCheque: { plannedBankDate: TODAY }, arrivalPaymentSplit: false });
  const booked = entriesOf(MONTH).filter((e) => e.reservationId === id && e.encaissementTtc);
  assert.equal(Math.round(booked.reduce((sum, e) => sum + e.encaissementTtc, 0) * 100), total);
  assert.equal(booked.every((e) => e.paidDate === TODAY), true);
});
