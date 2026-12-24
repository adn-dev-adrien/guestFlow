// specs/payments/cheque-planned-bank-date.md rule 31 — the cancellation of a stay names its cheque not cashed yet, before it is confirmed.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['accounting-export', 'sas'])) return;
const { db, planned, settlements, arrive, arrivingToday, reconcile } = require('./chequeSasExportFixture');
const { connect } = require('./chequePlannedBankDateFixture');
const cancellation = require('../domains/reservations/controllers/reservationCancellationController');

function noticeOf(id) {
  let body;
  const res = { status() { return this; }, json(value) { body = value; return this; } };
  cancellation.preview({ params: { id: String(id) } }, res);
  assert.equal(body.error, undefined, JSON.stringify(body));
  return body.chequeNotice;
}

test('a cheque not cashed yet is named with its amount, until the bank credits it', () => {
  connect(true);
  const id = arrivingToday();
  assert.equal(noticeOf(id), undefined);
  arrive(id, { arrivalPaymentCheque: { plannedBankDate: planned } });
  const [settlement] = settlements.listFor(id);
  const euros = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2 }).format(settlement.tenders[0].amountCents / 100);
  const notice = noticeOf(id).replace(/\s/g, ' ');
  assert.ok(notice.startsWith(`Chèque pas encore encaissé : ${euros.replace(/\s/g, ' ')} €.`), notice);
  assert.match(notice, /annulez d’abord ce paiement sur la fiche/);
  reconcile(id, `settlement-${settlement.id}-cheque`);
  db.prepare('UPDATE bank_reconciliation_lines SET amountCents = ? WHERE reservationId = ?').run(settlement.tenders[0].amountCents, id);
  assert.equal(noticeOf(id), undefined);
});

test('a card payment brings no notice', () => {
  const id = arrivingToday();
  db.prepare('UPDATE reservations SET balancePaid = 1, balancePaidDate = ? WHERE id = ?').run(planned, id);
  assert.equal(noticeOf(id), undefined);
});
