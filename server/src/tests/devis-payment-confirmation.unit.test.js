// specs/payments/quote-full-or-installments.md rules 16, 17, 19, 20 — the one entry point of a devis paid: it converts the devis, records the paiement intégral or
// builds the plan as printed and marks installment 1 paid, and refuses WITHOUT converting when the amount, the dates or the devis do not allow it.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const { confirmDevisPayment, recordPaid, judge } = require('../domains/devis/utils/devisPaymentConfirmation');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { todayIso } = require('../shared/localDate');

const { db, inDays } = f;
f.seed();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

let week = 0;
const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
function sentDevis(over = {}) {
  week += 1;
  const created = devisModel.create(f.stayBody({ startDate: inDays(120 + 7 * week), endDate: inDays(123 + 7 * week), ...over }));
  assert.ok(created.data, JSON.stringify(created));
  const snapshot = devisModel.recordOfferSnapshot(created.data.id);
  return { id: created.data.id, snapshot, row: rowOf(created.data.id) };
}
const cents = (euros) => Math.round(euros * 100);
const fakeDeps = () => {
  const calls = { notices: [], confirmations: [], emitted: [] };
  return {
    calls,
    deps: {
      emit: (name, payload) => calls.emitted.push([name, payload]),
      notifyOperator: async (notice) => { calls.notices.push(notice); },
      sendConfirmation: async (id) => { calls.confirmations.push(id); },
    },
  };
};

test('rule 16 — the full amount converts the devis and records the paiement intégral', async () => {
  const { id, snapshot } = sentDevis();
  const { deps, calls } = fakeDeps();
  const done = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.total), paidDate: todayIso(), source: 'transfer' }, deps);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.choice, 'full');
  const stay = rowOf(done.reservationId);
  assert.equal(stay.kind, 'reservation');
  assert.equal(stay.balancePaid, 1, 'the whole amount is one paid solde');
  assert.equal(rowOf(id).convertedReservationId, done.reservationId);
  await done.announced;
  assert.equal(calls.notices.length, 1, 'one push and e-mail on stay-payments (rule 20)');
  assert.equal(calls.notices[0].channel, 'stay-payments');
  assert.match(calls.notices[0].body, /paiement intégral/);
  assert.deepEqual(calls.confirmations, [done.reservationId], 'the guest confirmation follows reservation_confirmation');
  assert.ok(calls.emitted.some(([name]) => name === 'reservation.created'));
  const event = db.prepare("SELECT * FROM devis_payment_events WHERE kind = 'confirmed' AND devisId = ?").get(id);
  assert.equal(event.choice, 'full', 'the home row « Devis confirmés » (rule 20)');
});

test('rule 16 — the Acompte converts the devis, creates the three installments as printed and marks the first one paid', () => {
  const { id, snapshot } = sentDevis();
  const { deps } = fakeDeps();
  const done = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.installments[0].amount), source: 'transfer' }, deps);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.choice, 'installments');
  const plan = installmentsModel.listFor(done.reservationId);
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map((p) => p.dueDate), snapshot.installments.map((i) => i.dueDate), 'the dates of the PDF');
  assert.deepEqual(plan.map((p) => p.amountCents), snapshot.installments.map((i) => cents(i.amount)), 'the amounts of the PDF');
  assert.deepEqual(plan.map((p) => p.paid), [1, 0, 0]);
  assert.equal(rowOf(done.reservationId).installmentsTarget, snapshot.total);
});

test('rule 18 — the amount decides: another amount converts nothing', () => {
  const { id, snapshot } = sentDevis();
  const wrong = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.total) + 100, source: 'transfer' }, fakeDeps().deps);
  assert.deepEqual([wrong.ok, wrong.reason], [false, 'amount']);
  assert.equal(rowOf(id).convertedReservationId, null);
  const both = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.installments[0].amount) + cents(snapshot.installments[1].amount), source: 'transfer' }, fakeDeps().deps);
  assert.equal(both.reason, 'amount', 'Acompte + ECH2 is not the Acompte');
  const wrongChoice = confirmDevisPayment(db, { devisId: id, choice: 'full', amountCents: cents(snapshot.installments[0].amount), source: 'transfer' }, fakeDeps().deps);
  assert.equal(wrongChoice.reason, 'amount', 'the choice must be the one the amount makes');
});

test('rule 19 — dates no longer free: nothing is converted, the reason is given', () => {
  const { id, snapshot, row } = sentDevis();
  f.createStay({ startDate: row.startDate, endDate: row.endDate });
  const done = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.total), source: 'transfer' }, fakeDeps().deps);
  assert.deepEqual([done.ok, done.reason], [false, 'dates-taken']);
  assert.equal(rowOf(id).convertedReservationId, null);
  assert.equal(installmentsModel.listFor(id).length, 0);
});

test('rule 19 — a paid link converts anyway when the dates are taken (the money is in): the caller flags the clash', () => {
  const { id, snapshot, row } = sentDevis();
  f.createStay({ startDate: row.startDate, endDate: row.endDate });
  const done = confirmDevisPayment(db, { devisId: id, amountCents: null, choice: 'full', source: 'link', allowConflict: true, announce: false }, fakeDeps().deps);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.amountCents, cents(snapshot.total));
});

test('rule 19 — an expired devis whose dates are free is converted: the guest paid what they were shown', () => {
  const { id, snapshot } = sentDevis();
  db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(addDaysToIsoDate(todayIso(), -3), id);
  const done = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.total), source: 'transfer' }, fakeDeps().deps);
  assert.equal(done.ok, true, JSON.stringify(done));
});

test('rule 19 — a refused, deleted or already converted devis is not converted', () => {
  const refused = sentDevis();
  db.prepare("UPDATE reservations SET devisStatus = 'refused' WHERE id = ?").run(refused.id);
  assert.equal(confirmDevisPayment(db, { devisId: refused.id, amountCents: cents(refused.snapshot.total), source: 'transfer' }, fakeDeps().deps).reason, 'refused');
  assert.equal(rowOf(refused.id).convertedReservationId, null);

  assert.equal(confirmDevisPayment(db, { devisId: 987654, amountCents: 1000, source: 'transfer' }, fakeDeps().deps).reason, 'deleted');

  const first = sentDevis();
  const done = confirmDevisPayment(db, { devisId: first.id, amountCents: cents(first.snapshot.total), source: 'transfer' }, fakeDeps().deps);
  assert.equal(done.ok, true);
  const again = confirmDevisPayment(db, { devisId: first.id, amountCents: cents(first.snapshot.total), source: 'transfer' }, fakeDeps().deps);
  assert.deepEqual([again.ok, again.reason, again.reservationId], [false, 'converted', done.reservationId]);
});

test('edge case — a devis re-priced after sending is not certain: the amount the guest was shown no longer is the devis\'s', () => {
  const { id, snapshot } = sentDevis();
  db.prepare('UPDATE reservations SET balanceAmount = balanceAmount + 50 WHERE id = ?').run(id);
  const verdict = judge(db, id, { amountCents: cents(snapshot.total) });
  assert.deepEqual([verdict.ok, verdict.reason], [false, 'repriced']);
});

test('rule 16 — the reconciliation converts without marking: its own writer records the money, `recordPaid` does it when that writer refuses', () => {
  const { id, snapshot } = sentDevis();
  const done = confirmDevisPayment(db, { devisId: id, amountCents: cents(snapshot.installments[0].amount), source: 'transfer', markPaid: false, announce: false }, fakeDeps().deps);
  assert.equal(done.ok, true);
  assert.equal(done.ledgerKey, 'installment-1');
  assert.deepEqual(installmentsModel.listFor(done.reservationId).map((p) => p.paid), [0, 0, 0], 'nothing recorded yet');
  recordPaid(db, done, { paidDate: todayIso(), method: 'transfer' }, fakeDeps().deps);
  assert.deepEqual(installmentsModel.listFor(done.reservationId).map((p) => p.paid), [1, 0, 0]);
});
