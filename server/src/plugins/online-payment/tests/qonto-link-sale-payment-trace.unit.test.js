// specs/resources/outside-booking-fiche-page.md rule 30 (amended 2026-12-09) and specs/accounting/qonto-online-payouts.md rule 10 — a sale paid by a
// Qonto link (no Mollie split) is « Rapproché » on its fiche once its reconciliation line exists: the line writes a second trace in
// `bank_reconciliation_sale_payments`, « Défaire » takes it back, `reconciliation_v9` backfills the lines written before.
const test = require('node:test');
const assert = require('node:assert/strict');
const reco = require('./reconciliationFixture');
const { createReconciliationModel } = require('../reconciliation/reconciliationModel');
const { upV9 } = require('../reconciliation/schema');
const { badgesOf } = require('../../../domains/payments/utils/salePaymentReconciliation');

// payment-row-status rule 9 — a payment waits for the bank only on a day a live plugin follows: this suite follows every day.
require('../../sdk/registry').configure({ isActive: () => true, allows: () => true });
require('../../sdk/createContext').createContext('online-payment', { db: null }).ledgerBankStates(() => null, { watches: () => true });

const { db } = reco;
const model = createReconciliationModel(db);

function clean() {
  reco.reset();
  db.prepare('DELETE FROM bank_reconciliation_sale_payments').run();
  db.prepare('DELETE FROM standalone_sale_payments').run();
  db.prepare('DELETE FROM standalone_sales').run();
}

/** A sale with one payment recorded by link `linkId` (id of the payment returned). */
function linkPayment(linkId) {
  const saleId = db.prepare("INSERT INTO standalone_sales (soldAt, totalCents, status) VALUES ('2026-12-07T10:00:00Z', 4000, 'paid')").run().lastInsertRowid; // date-literal-ok: stored label only, nothing compares it with today
  return db.prepare("INSERT INTO standalone_sale_payments (saleId, paidAt, receivedCents, source) VALUES (?, '2026-12-07', 4000, ?)") // date-literal-ok: stored label only, nothing compares it with today
    .run(saleId, `payment-link:${linkId}`).lastInsertRowid;
}
const badge = (id) => badgesOf([{ id, source: db.prepare('SELECT source FROM standalone_sale_payments WHERE id = ?').get(id).source, tenders: [] }]).get(id);
const traces = () => db.prepare('SELECT transactionId, salePaymentId, amountCents FROM bank_reconciliation_sale_payments ORDER BY transactionId, salePaymentId').all();
const line = (transactionId, ledgerKey, extra = {}) => ({ transactionId, reservationId: 0, ledgerKey, amountCents: 4000, ...extra });

test('rule 30 — a line of a Qonto link payment writes its trace: the payment reads « Rapproché »', () => {
  clean();
  const pay = linkPayment(30);
  assert.equal(badge(pay).label, 'À rapprocher');
  model.addLine(line('tx-1', 'sale:outsideSession:tok:2026-12-07:link-30', { auto: true }));
  assert.deepEqual(traces(), [{ transactionId: 'tx-1', salePaymentId: pay, amountCents: 4000 }]);
  assert.equal(badge(pay).label, 'Rapproché');
});

test('rule 30 — a manual line (operator) writes the trace too', () => {
  clean();
  const pay = linkPayment(31);
  model.addLine(line('tx-2', 'sale:visit:abc:2026-12-07:link-31', { createdBy: 1 }));
  assert.deepEqual(traces().map((t) => t.salePaymentId), [pay]);
});

test('rule 30 — « Défaire » removes the trace: the payment is « À rapprocher » again', () => {
  clean();
  const pay = linkPayment(30);
  model.addLine(line('tx-1', 'sale:outsideSession:tok:2026-12-07:link-30'));
  const removed = model.removeLinesOfTransaction('tx-1');
  assert.equal(removed.length, 1);
  assert.deepEqual(traces(), []);
  assert.equal(badge(pay).label, 'À rapprocher');
});

test('rule 30 — undoing a card day batch leaves a link trace of another credit alone', () => {
  clean();
  const pay = linkPayment(30);
  const card = db.prepare("INSERT INTO standalone_sale_payments (saleId, paidAt, receivedCents, source) VALUES ((SELECT saleId FROM standalone_sale_payments LIMIT 1), '2026-12-07', 100, NULL)").run().lastInsertRowid; // date-literal-ok: stored label only, nothing compares it with today
  model.addLine(line('tx-link', 'sale:outsideSession:tok:2026-12-07:link-30'));
  model.addSalePayments({ transactionId: 'tx-batch', payments: [{ id: card, cents: 100 }] });
  model.removeSalePayments('tx-batch');
  model.removeLinesOfTransaction('tx-batch');
  assert.deepEqual(traces(), [{ transactionId: 'tx-link', salePaymentId: pay, amountCents: 4000 }]);
});

test('rule 30 — link 3 does not cover link 30', () => {
  clean();
  linkPayment(3);
  const other = linkPayment(30);
  model.addLine(line('tx-1', 'sale:outsideSession:tok:2026-12-07:link-30'));
  assert.deepEqual(traces().map((t) => t.salePaymentId), [other]);
});

test('rule 30 — a Mollie split line (#immediat) and a stay line write no trace', () => {
  clean();
  linkPayment(30);
  model.addLine(line('tx-1', 'sale:outsideSession:tok:2026-12-07:link-30#immediat'));
  model.addLine({ transactionId: 'tx-2', reservationId: 5, ledgerKey: 'sale:x:link-30', amountCents: 4000 });
  model.addLine(line('tx-3', 'sale:outsideSession:tok:2026-12-07:link-99'));
  assert.deepEqual(traces(), []);
});

test('rule 30 — reconciliation_v9 backfills the existing lines exactly once and only where the payment exists', () => {
  clean();
  const pay = linkPayment(30);
  const insert = db.prepare('INSERT INTO bank_reconciliation_lines (transactionId, reservationId, ledgerKey, amountCents, createdAt, createdBy, auto) VALUES (?, 0, ?, 4000, ?, NULL, 1)');
  insert.run('tx-1', 'sale:outsideSession:tok:2026-12-07:link-30', '2026-12-08T09:00:00.000Z'); // date-literal-ok: stored label only, nothing compares it with today
  insert.run('tx-2', 'sale:outsideSession:tok:2026-12-07:link-77', '2026-12-08T09:00:00.000Z'); // date-literal-ok: stored label only, nothing compares it with today
  insert.run('tx-3', 'sale:outsideSession:tok:2026-12-07:link-30#immediat', '2026-12-08T09:00:00.000Z'); // date-literal-ok: stored label only, nothing compares it with today
  const logs = [];
  assert.equal(upV9(db, (m) => logs.push(m)), 1);
  assert.equal(upV9(db, (m) => logs.push(m)), 0);
  assert.deepEqual(traces(), [{ transactionId: 'tx-1', salePaymentId: pay, amountCents: 4000 }]);
  assert.equal(logs.length, 1);
  assert.equal(db.prepare('SELECT createdAt FROM bank_reconciliation_sale_payments').get().createdAt, '2026-12-08T09:00:00.000Z'); // date-literal-ok: stored label only, nothing compares it with today
  assert.equal(badge(pay).label, 'Rapproché');
});

test('rule 30 — « Défaire » through the controller removes the trace', () => {
  clean();
  const pay = linkPayment(30);
  const { controller, transactions } = reco.build({ startDate: reco.dayAt(-60) });
  transactions.upsertMany([{ id: 'tx-9', amountCents: 4000, currency: 'EUR', settledAt: `${reco.dayAt(-1)}T08:00:00.000Z`, operationType: 'income', label: 'x', counterpartyName: 'x' }], { bankAccountId: 'acc-1' });
  model.addLine(line('tx-9', 'sale:outsideSession:tok:2026-12-07:link-30'));
  assert.equal(badge(pay).label, 'Rapproché');
  const answer = controller.undo({ transactionId: 'tx-9', user: reco.USER });
  assert.equal(answer.status, 200);
  assert.deepEqual(traces(), []);
  assert.equal(badge(pay).label, 'À rapprocher');
});
