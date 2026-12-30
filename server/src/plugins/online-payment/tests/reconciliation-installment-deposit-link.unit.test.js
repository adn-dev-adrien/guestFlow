// specs/accounting/qonto-online-payouts.md rules 4 and 9 — the « Payer l'acompte » link of a devis (`installment-deposit`, no installment id, kept on the devis)
// is installment 1 of the stay it creates: its « Paiements en ligne » credit confirms itself. Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, dayAt, TODAY, addReservation, credit, build, reset } = require('./reconciliationFixture');
const { QONTO_ACQUIRING_SINCE, setAcquiringSinceForTests } = require('../reconciliation/qontoAcquiring');
const { createPaymentIds } = require('../reconciliation/paymentIds');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');
const installments = require('../../../domains/payments/models/installmentsModel').buildModel(db);
const { optionalPlugin, skipWithout } = require('../../sdk/testing');

const { create: createSynthesisModel } = optionalPlugin(() => require('../../accounting-export/synthesisModel'));

setAcquiringSinceForTests(QONTO_ACQUIRING_SINCE);
test.beforeEach(() => { db.prepare('DELETE FROM reservation_installments').run(); reset(); });

const PAID_DAY = dayAt(-3);

/** A stay in three installments born from a devis whose Acompte link was paid on `PAID_DAY`. */
function convertedStay() {
  const devis = addReservation({ kind: 'devis', finalPrice: 1500, balanceAmount: 1500 });
  const stay = addReservation({ startDate: dayAt(200), endDate: dayAt(207), finalPrice: 1500, balanceAmount: 0, balanceDueDate: null, installmentsTarget: 1500, installmentsPaidAmount: 500, installmentsUnpaidAmount: 1000 });
  db.prepare('UPDATE reservations SET convertedReservationId = ? WHERE id = ?').run(stay, devis);
  const add = db.prepare('INSERT INTO reservation_installments (reservationId, number, dueDate, amountCents, paid, paidDate, paidMethod) VALUES (?, ?, ?, 50000, ?, ?, ?)');
  [1, 2, 3].forEach((n) => add.run(stay, n, dayAt(n * 30), n === 1 ? 1 : 0, n === 1 ? PAID_DAY : null, n === 1 ? 'link' : null));
  const link = paymentLinks.create({ reservationId: devis, type: 'installment-deposit', amountCents: 50000, provider: 'qonto', providerLinkId: `D${devis}`, url: 'u', status: 'open' });
  paymentLinks.markPaid(link.id, { providerPaymentId: 'pay-deposit', paidAt: `${PAID_DAY}T10:00:00Z` });
  return stay;
}

test('qonto-online-payouts rules 4, 9: the credit of a devis Acompte link is confirmed alone onto installment 1, which keeps its payment day', async () => {
  const stay = convertedStay();
  const batchDay = dayAt(-2);
  const { controller, transactions } = build();
  transactions.upsertMany([credit('t1', 50000, {
    settledAt: `${batchDay}T06:00:00.000Z`, operationType: 'card_acquirer_online_payout', label: 'Paiements en ligne', counterpartyName: 'Paiements en ligne',
    reference: `Paiements-En-Ligne-${batchDay.split('-').reverse().join('-')}`,
  })], { bankAccountId: 'acc-1' });
  await controller.readNow({});
  const lines = db.prepare('SELECT reservationId, ledgerKey, amountCents, auto FROM bank_reconciliation_lines').all();
  assert.deepEqual(lines, [{ reservationId: stay, ledgerKey: 'installment-1', amountCents: 50000, auto: 1 }]);
  const plan = installments.listFor(stay);
  assert.deepEqual(plan.map((i) => Number(i.paid)), [1, 0, 0]);
  assert.equal(plan[0].paidDate, PAID_DAY);
  assert.equal(plan[0].paidMethod, 'link');
});

test('accounting-receipts-connector rule 18: installment 1 paid by the devis Acompte link carries its provider payment id, installment 2 none', () => {
  const stay = convertedStay();
  const ids = createPaymentIds({ db, core: { listInstallments: (id) => installments.listFor(id), listLinks: (id) => paymentLinks.listForStay(id) } });
  assert.equal(ids.stayPaymentId(stay, 'installment-1'), 'pay-deposit');
  assert.equal(ids.stayPaymentId(stay, 'installment-2'), null);
});

test('accounting-synthesis rule 13: installment 1 paid by the devis Acompte link reads « Lien de paiement »', { skip: skipWithout(['accounting-export']) }, () => {
  const stay = convertedStay();
  const means = createSynthesisModel(db, { accountingModel: {}, finance: {}, dashboard: {} }).meansResolver();
  const entry = (number) => ({ reservationId: stay, kind: 'installment', platform: 'direct', paidDate: TODAY, installment: { number } });
  assert.equal(means(entry(1)), 'paymentLink');
  assert.equal(means(entry(2)), 'recorded');
});
