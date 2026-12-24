// specs/payments/cheque-planned-bank-date.md rule 10 — an acompte or an installment paid by cheque earlier leaves the rest of the stay and the
// complement to ONE payment at the check-in, in any method; the earlier cheque does not move, and each cheque is shown for itself.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['accounting-export'])) return;
const {
  db, TODAY, planned, cheque, settlements, arrive, arrivalTotalCents, opened, arrivingToday, stored,
} = require('../../../tests/chequeSasExportFixture');
const { WITH_ACOMPTE, forced, fiche, mark } = require('../../../tests/moneyLedgerFixture');
const service = require('../../../domains/payments/utils/paymentSettlementService');
const installments = require('../../../domains/payments/models/installmentsModel');
const plans = require('../../../domains/payments/controllers/installmentsController');
const sas = require('../controller');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const earlier = addDaysToIsoDate(TODAY, 3);
const cents = (euros) => Math.round(Number(euros) * 100);
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const preview = (id) => {
  let body;
  sas.previewArrival({ params: { id: String(id) }, body: {}, query: {}, user: { id: 1, role: 'admin' } }, { status() { return this; }, json(b) { body = b; return this; } });
  return body;
};

function acompteByCheque() {
  const stay = fiche(WITH_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  const due = cents(rowOf(stay.id).depositAmount);
  const res = mark(stay.id, { depositPaid: true, depositPaidDate: TODAY, expectedAmountCents: due, tenders: [{ method: 'cheque', amountCents: due, plannedBankDate: earlier }] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return { id: stay.id, kept: stored(stay.id)[0], paidCents: due };
}

function firstInstallmentByCheque() {
  const id = arrivingToday();
  const stayCents = arrivalTotalCents(id) - 3000;
  plans.createFromSchedule(id, [
    { number: 1, dueDate: planned, amountCents: 20000 }, { number: 2, dueDate: planned, amountCents: stayCents - 20000 },
  ], stayCents);
  const [first] = installments.listFor(id);
  installments.markPaid(first.id, { paidDate: TODAY, method: 'cheque' });
  service.recordInstallmentCheques(id, earlier, TODAY, [first.id]);
  return { id, kept: stored(id)[0], paidCents: 20000 };
}

const totalCents = (id) => settlements.listFor(id).reduce((sum, s) => sum + s.tenders.reduce((part, t) => part + t.amountCents, 0), 0);

for (const [label, prepared] of [['acompte', acompteByCheque], ['first installment', firstInstallmentByCheque]]) {
  test(`${label} by cheque: the rest is one payment, by CB, cheque, or several methods`, () => {
    for (const method of ['card', 'cheque', 'split']) {
      const { id, kept, paidCents } = prepared();
      const recap = preview(id);
      assert.equal(recap.unifiable, true, `${method}: unifiable`);
      const due = cents(recap.totalAtArrival);
      if (method === 'split' && label === 'first installment') continue; // a plan takes no « Plusieurs moyens » (mixed-method-payments)
      const res = arrive(id, {
        card: { arrivalPaymentMode: 'card' },
        cheque: { arrivalPaymentCheque: cheque },
        split: { arrivalPaymentMode: 'split', arrivalPaymentTenders: [{ method: 'card', amountCents: due - 5480 }, { method: 'cash', amountCents: 5480, internal: false }] },
      }[method]);
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal(res.body.warning, null, `${method}: ${JSON.stringify(res.body.warning)}`);
      const r = rowOf(id);
      assert.equal(r.complementPaid, 1, method);
      if (label === 'acompte') assert.equal(r.balancePaid, 1, `${method}: the solde`);
      else assert.ok(installments.listFor(id).every((i) => i.paidDate), `${method}: every installment ${JSON.stringify(installments.listFor(id))}`);
      assert.deepEqual(stored(id)[0], kept, `${method}: the earlier cheque is untouched`);
      if (method !== 'card') assert.equal(totalCents(id), paidCents + due, method);

      // Opened again and validated unchanged: the stay is read-only, the complement answered as it was.
      assert.equal(preview(id).unifiable, false, `${method}: reopened`);
      const money = () => [stored(id), Object.entries(rowOf(id)).filter(([k]) => /paid|amount|group/i.test(k)), installments.listFor(id)];
      const before = money();
      const again = arrive(id, method === 'cheque' ? {} : { complementSettled: true, complementPaidCash: false });
      assert.equal(again.statusCode, 200, JSON.stringify(again.body));
      assert.deepEqual(money(), before, `${method}: unchanged`);
    }
  });
}

test('two cheques on the stay are shown one by one, with their own dates', () => {
  const { id, paidCents } = acompteByCheque();
  const stayDue = cents(preview(id).stayDue);
  arrive(id, { arrivalPaymentSplit: true, stayPaymentCheque: cheque });
  const { stay } = opened(id, 'arrival').cheques;
  assert.equal(cents(stay.amount), paidCents + stayDue);
  assert.deepEqual(stay.lines, [{ plannedBankDate: earlier, amount: paidCents / 100 }, { plannedBankDate: planned, amount: stayDue / 100 }]);
});

test('a cheque of 100 € beside a CB over both blocks counts 100 € in all, on the stay', () => {
  const id = arrivingToday();
  const due = arrivalTotalCents(id);
  const res = arrive(id, { arrivalPaymentMode: 'split', arrivalPaymentTenders: [{ method: 'cheque', amountCents: 10000, plannedBankDate: planned }, { method: 'card', amountCents: due - 10000 }] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const { cheques } = opened(id, 'arrival');
  assert.deepEqual([cheques.stay.amount, cheques.arrival.amount], [100, 0]);
});

test('a solde partly paid by cheque, the rest left due, is no single payment: the fiche collects that rest', () => {
  const id = arrivingToday();
  const due = cents(rowOf(id).balanceAmount);
  const res = mark(id, { balancePaid: true, balancePaidDate: TODAY, expectedAmountCents: due, tenders: [{ method: 'cheque', amountCents: due - 5000, plannedBankDate: planned }], shortfall: { kind: 'due' } });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(preview(id).unifiable, false);
});

test('an installment paid by cheque before this version keeps saying what it said when the rest is paid by cheque', () => {
  const { id } = (() => {
    const made = arrivingToday();
    const stayCents = arrivalTotalCents(made) - 3000;
    plans.createFromSchedule(made, [
      { number: 1, dueDate: planned, amountCents: 20000 }, { number: 2, dueDate: planned, amountCents: stayCents - 20000 },
    ], stayCents);
    installments.markPaid(installments.listFor(made)[0].id, { paidDate: TODAY, method: 'cheque' });
    return { id: made };
  })();
  const [first, second] = installments.listFor(id);
  assert.equal(arrive(id, { arrivalPaymentCheque: cheque }).statusCode, 200);
  const keys = settlements.listFor(id).filter((s) => s.targetKind === 'installment').map((s) => Number(s.targetKey));
  assert.deepEqual(keys, [second.id]);
  assert.deepEqual(installments.listFor(id)[0], first);
});

test('money added to the complement and paid by a second cheque is shown on the complement', () => {
  const id = arrivingToday();
  arrive(id, { arrivalPaymentCheque: cheque });
  const before = opened(id, 'arrival').cheques;
  db.prepare('UPDATE reservations SET complementAmount = complementAmount + 20 WHERE id = ?').run(id);
  const [group] = settlements.listFor(id);
  const added = service.collectRemainder({
    reservationId: id, targetKind: group.targetKind, targetKey: group.targetKey, date: TODAY, tenders: [{ method: 'cheque', amountCents: 2000, plannedBankDate: earlier }],
  });
  assert.equal(added.ok, true, JSON.stringify(added));
  const { stay, arrival } = opened(id, 'arrival').cheques;
  assert.deepEqual(stay, before.stay);
  assert.deepEqual(arrival.lines, [{ plannedBankDate: planned, amount: 30 }, { plannedBankDate: earlier, amount: 20 }]);
});

test('reception is not told what a cheque paid of the stay', () => {
  const { id } = acompteByCheque();
  const as = (role) => {
    let body;
    sas.previewArrival({ params: { id: String(id) }, body: {}, query: {}, user: { id: 2, role } }, { status() { return this; }, json(b) { body = b; return this; } });
    return body.stayCheque;
  };
  assert.ok(as('admin'));
  assert.equal(as('reception'), undefined);
});
