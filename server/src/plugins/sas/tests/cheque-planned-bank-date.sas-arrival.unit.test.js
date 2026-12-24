// specs/payments/cheque-planned-bank-date.md rules 1, 6-7 — « Chèque » at the arrival SAS, and what reception stays refused.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, NO_ACOMPTE, TODAY, forced, fiche,
} = require('../../../tests/moneyLedgerFixture');
require('../../sdk/registry').configure({ isActive: () => true, allows: () => true });
const sas = require('../controller');
const pendingSas = require('../pendingController');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');
const { updatePayment } = require('../../../domains/reservations/controllers/reservationsPaymentController');
const { settleArrivalPayment } = require('../../../domains/reservations/controllers/reservationsArrivalPaymentController');

// A stay arriving today: its solde still due and 30,00 € of arrival complement.
function arrivingToday() {
  const stay = fiche(NO_ACOMPTE, 'direct', { customOptions: [forced(30)] });
  db.prepare("UPDATE reservations SET startDate = ?, endDate = date(?, '+2 day') WHERE id = ?").run(TODAY, TODAY, stay.id);
  return stay.id;
}
const arrive = (id, body, role = 'admin') => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  sas.commitArrival({ params: { id: String(id) }, body, user: { id: 1, role } }, res);
  return res;
};
const stored = (id) => db.prepare('SELECT balanceAmount, balancePaid, complementAmount, complementPaid, complementPaidCash FROM reservations WHERE id = ?').get(id);
const lines = (id) => settlements.listFor(id).flatMap((s) => s.tenders.map((t) => [t.method, t.amountCents, t.plannedBankDate]));
const cents = (euros) => Math.round(euros * 100);
const planned = { plannedBankDate: TODAY };

// specs/payments/cheque-planned-bank-date.md rules 1, 6
test('rules 1, 6 — one cheque for the single arrival payment: the solde and the complement paid, one line of their total', () => {
  const id = arrivingToday();
  const res = arrive(id, { arrivalPaymentCheque: planned });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const r = stored(id);
  assert.deepEqual([r.balancePaid, r.complementPaid, r.complementPaidCash], [1, 1, 0]);
  assert.ok(r.complementAmount > 0);
  assert.deepEqual(lines(id), [['cheque', cents(r.balanceAmount) + cents(r.complementAmount), TODAY]]);
});

// specs/payments/cheque-planned-bank-date.md rules 1, 6
test('rules 1, 6 — « Régler séparément »: a cheque for the stay alone records the solde only', () => {
  const id = arrivingToday();
  const res = arrive(id, { arrivalPaymentSplit: true, stayPaymentCheque: planned, complementSettled: false });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const r = stored(id);
  assert.deepEqual([r.balancePaid, r.complementPaid], [1, 0]);
  assert.deepEqual(lines(id), [['cheque', cents(r.balanceAmount), TODAY]]);
});

// specs/payments/cheque-planned-bank-date.md rule 7
test('rule 7 — reception takes a cheque for the arrival complement, never for the stay', () => {
  const id = arrivingToday();
  const res = arrive(id, { arrivalPaymentCheque: planned, stayPaymentCheque: planned }, 'reception');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const r = stored(id);
  assert.deepEqual([r.balancePaid, r.complementPaid], [0, 1]);
  assert.deepEqual(lines(id), [['cheque', cents(r.complementAmount), TODAY]]);
});

// specs/payments/cheque-planned-bank-date.md rule 7 — what reception could not do with « CB / Chèque », a cheque does not open.
test('rule 7 — reception is refused a cheque on the fiche, the single payment and the pending complement', () => {
  const id = arrivingToday();
  const reception = { id: 2, role: 'reception', roles: ['reception'] };
  const answer = (handler, body) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    handler({ params: { id: String(id) }, body, user: reception }, res);
    return res;
  };
  const tenders = [{ method: 'cheque', amountCents: 3000, plannedBankDate: TODAY }];
  assert.equal(answer(updatePayment, { complementPaid: true, complementPaidDate: TODAY, tenders }).statusCode, 403);
  assert.equal(answer(settleArrivalPayment, { mode: 'split', date: TODAY, tenders }).statusCode, 403);
  db.prepare("UPDATE reservations SET arrivalSasDoneAt = ?, checkInDone = 1 WHERE id = ?").run(TODAY, id);
  assert.equal(answer(pendingSas.settle, { item: 'complement', mode: 'cheque', plannedBankDate: TODAY }).statusCode, 403);
  assert.equal(stored(id).complementPaid, 0);
  assert.equal(settlements.listFor(id).length, 0);
});
