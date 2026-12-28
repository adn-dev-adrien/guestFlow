// specs/accounting/qonto-bank-reconciliation.md rules 31 and 52 and reconciliation-link-any-fiche.md rule 17 (reading) — a card batch the day's
// outside-stay sales account for is explained: proposed (« probable », no fiche), confirmed by recording those payments, never « Non rattaché ».
const test = require('node:test');
const assert = require('node:assert/strict');
const reco = require('./reconciliationFixture');
const payments = require('../../../domains/payments/models/standalonePaymentsModel');
const { badgesOf } = require('../../../domains/payments/utils/salePaymentReconciliation');

// payment-row-status rule 9 — a payment waits for the bank only on a day a live plugin follows: this suite follows every day.
require('../../sdk/registry').configure({ isActive: () => true, allows: () => true });
require('../../sdk/createContext').createContext('online-payment', { db: null }).ledgerBankStates(() => null, { watches: () => true });

const { db } = reco;
const DAY = reco.dayAt(-12);

function clean() {
  reco.reset();
  ['bank_reconciliation_sale_payments', 'standalone_sale_payments', 'standalone_sales'].forEach((t) => db.prepare(`DELETE FROM ${t}`).run());
  db.prepare("DELETE FROM payment_allocations WHERE documentRef LIKE 'standalone:%'").run();
}
/** A visit paid `cents` by card on DAY: a core standalone sale and its payment (id returned). */
function visit(cents) {
  const saleId = db.prepare('INSERT INTO standalone_sales (soldAt, totalCents, status) VALUES (?, ?, ?)').run(`${DAY}T10:00:00Z`, cents, 'paid').lastInsertRowid;
  return payments.record({ saleId, paidAt: DAY, tenders: [{ method: 'card', amountCents: cents }], receivedCents: cents, allocations: [] });
}
const batch = (id, cents) => ({
  id, amountCents: cents, currency: 'EUR', settledAt: `${DAY}T08:00:00.000Z`, operationType: 'income', label: 'Paiements facturés',
  counterpartyName: 'Paiements facturés', reference: `Paiements-En-Personne-${DAY.split('-').reverse().join('-')}`,
});
function setup(credits) {
  const ctx = reco.build({ startDate: reco.dayAt(-60) });
  ctx.transactions.upsertMany(credits, { bankAccountId: 'acc-1' });
  return ctx;
}
const todoCredit = (controller, id) => controller.list({ view: 'todo' }).body.credits.find((c) => c.transactionId === id);
const badge = (paymentId) => badgesOf([{ id: paymentId, source: null, tenders: [{ method: 'card' }] }]).get(paymentId).label;

test('rule 52 — a day of outside sales only: the batch is proposed with no fiche, not « Non rattaché », not an écart', () => {
  clean();
  const pay = visit(4000);
  const { controller } = setup([batch('b1', 4000)]);
  const credit = todoCredit(controller, 'b1');
  assert.equal(credit.status, 'proposed');
  assert.equal(credit.proposal.confidenceLabel, 'probable');
  assert.equal(credit.proposal.amountCents, 4000);
  assert.equal(credit.note, null);
  const page = controller.list({ view: 'todo' }).body;
  assert.equal(page.counts.unmatched, 0);
  assert.equal(page.counts.proposed, 1);
  assert.deepEqual([controller.attention().gaps, controller.attention().unmatched], [0, 0]);
  assert.equal(badge(pay), 'À rapprocher');
  // « Confirmer » writes the sale payments only.
  const answer = controller.confirmAll({ proposalIds: [credit.proposal.id], amounts: { [credit.proposal.id]: 4000 }, user: reco.USER });
  assert.equal(answer.body.confirmed.length, 1, JSON.stringify(answer.body));
  assert.deepEqual(db.prepare('SELECT transactionId, salePaymentId, amountCents FROM bank_reconciliation_sale_payments').all(), [{ transactionId: 'b1', salePaymentId: pay, amountCents: 4000 }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bank_reconciliation_lines').get().n, 0);
  assert.equal(badge(pay), 'Rapproché');
  const after = controller.list({ view: 'todo' }).body;
  assert.equal(after.credits.length, 0);
  assert.equal(after.counts.unmatched + after.counts.proposed, 0);
  assert.deepEqual([controller.attention().gaps, controller.attention().unmatched], [0, 0]);
  // « Défaire » on the credit takes the payments back: the proposal is there again.
  assert.equal(controller.undo({ transactionId: 'b1', user: reco.USER }).status, 200);
  assert.equal(todoCredit(controller, 'b1').status, 'proposed');
});

test('rule 52 — a batch with a stay and a visit: once the stay part is confirmed, the credit is reconciled, not « Non rattaché »', () => {
  clean();
  visit(4000);
  const stay = reco.addReservation({ finalPrice: 100, depositAmount: 0, balanceAmount: 100, balancePaid: 1, balancePaidDate: DAY, startDate: reco.dayAt(-20), endDate: reco.dayAt(-18) });
  const { controller } = setup([batch('b1', 14000)]);
  const item = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items).find((i) => i.reservation.id === stay);
  assert.equal(controller.confirmAll({ proposalIds: [item.proposal.id], user: reco.USER }).body.confirmed.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bank_reconciliation_sale_payments').get().n, 1);
  assert.equal(controller.list({ view: 'todo' }).body.credits.length, 0, 'no leftover credit');
  assert.equal(controller.list({ view: 'other' }).body.credits.length, 0);
  assert.deepEqual([controller.attention().gaps, controller.attention().unmatched], [0, 0]);
});

test('rule 52 — outside sales that do not account for the whole credit leave it « Non rattaché »', () => {
  clean();
  visit(4000);
  const { controller } = setup([batch('b1', 5000)]);
  const credit = todoCredit(controller, 'b1');
  assert.equal(credit.status, 'unmatched');
  assert.equal(credit.proposal, null);
  assert.equal(controller.attention().unmatched, 1);
});

test('rule 52 — the Qonto link traces of a sale do not count twice: a credit with a link line keeps its own remaining', () => {
  clean();
  const pay = visit(4000);
  db.prepare("UPDATE standalone_sale_payments SET source = 'payment-link:5' WHERE id = ?").run(pay);
  const { controller, model } = setup([batch('b2', 6000)]);
  model.addLine({ transactionId: 'b2', reservationId: 0, ledgerKey: 'sale:visit:abc:' + DAY + ':link-5', amountCents: 4000 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bank_reconciliation_sale_payments').get().n, 1);
  assert.equal(todoCredit(controller, 'b2').remainingCents, 2000, 'the line counts 4000 once, the trace adds nothing');
});

test('rule 52 — « Tout confirmer » counts the sales-only proposal, and once confirmed the batch is listed « Rapprochés » with its « Défaire »', () => {
  clean();
  visit(4000);
  const { controller } = setup([batch('b1', 4000)]);
  const todo = controller.list({ view: 'todo' }).body;
  assert.equal(todo.counts.proposed, 1);
  assert.equal(todo.bulk.count, 1, 'the counter and the bar agree');
  assert.equal(todo.bulk.totalCents, 4000);
  assert.deepEqual(todo.bulk.proposalIds, [todo.credits[0].proposal.id]);
  assert.equal(controller.list({ view: 'done' }).body.credits.length, 0);
  assert.equal(controller.confirmAll({ proposalIds: todo.bulk.proposalIds, amounts: todo.bulk.amounts, user: reco.USER }).body.confirmed.length, 1);
  const done = controller.list({ view: 'done' }).body;
  assert.deepEqual(done.credits.map((c) => [c.transactionId, c.status, c.canUndo]), [['b1', 'reconciled', true]]);
  assert.equal(done.counts.reconciled, 1);
  assert.deepEqual(controller.list({ view: 'done', filter: 'reconciled' }).body.credits.map((c) => c.transactionId), ['b1']);
  assert.equal(controller.list({ view: 'todo' }).body.credits.length, 0);
  assert.equal(controller.undo({ transactionId: 'b1', user: reco.USER }).status, 200);
  assert.equal(controller.list({ view: 'done' }).body.credits.length, 0);
  assert.equal(todoCredit(controller, 'b1').status, 'proposed');
});

test('rule 52 — a credit reconciled by fiche lines is not listed as a sales-only credit', () => {
  clean();
  visit(4000);
  const stay = reco.addReservation({ finalPrice: 100, depositAmount: 0, balanceAmount: 100, balancePaid: 1, balancePaidDate: DAY, startDate: reco.dayAt(-20), endDate: reco.dayAt(-18) });
  const { controller } = setup([batch('b1', 14000)]);
  const item = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items).find((i) => i.reservation.id === stay);
  controller.confirmAll({ proposalIds: [item.proposal.id], user: reco.USER });
  assert.equal(controller.list({ view: 'done' }).body.credits.length, 0, 'its « Défaire » is on the fiche row');
});
