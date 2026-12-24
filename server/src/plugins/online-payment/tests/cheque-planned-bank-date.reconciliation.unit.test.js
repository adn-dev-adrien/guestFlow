// specs/payments/cheque-planned-bank-date.md rules 11-14 — the cheque is a receipt of its own on the bank reconciliation.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, addReservation, TODAY, dayAt, USER, build, credit, row,
} = require('./reconciliationFixture');
const { expectedReceipts } = require('../reconciliation/expectedReceipts');
const { stateOfReceipt } = require('../reconciliation/receiptStates');
const { buildLedger } = require('../../../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../../../domains/pricing/utils/arrivalPaymentGroup');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');

const PAID = dayAt(-20);
const PLANNED = dayAt(5);

function stay() {
  const id = addReservation({ balanceAmount: 700, balancePaid: 1, balancePaidDate: PAID });
  settlements.insert({
    reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate: PAID, dueCents: 70000, shortfallCents: 0, shortfallKind: null,
    parts: [{ kind: 'balance', key: 'balance', amountCents: 70000 }],
    lines: [{ method: 'cheque', amountCents: 50000, plannedBankDate: PLANNED }, { method: 'card', amountCents: 20000 }],
  });
  const receipts = expectedReceipts({
    db, startDate: dayAt(-22), today: TODAY, buildLedger, parseGroup, listLinks: (rid) => paymentLinks.listForReservation(rid),
  }).filter((r) => r.reservationId === id);
  return { id, settlementId: settlements.listFor(id)[0].id, receipts };
}

// specs/payments/cheque-planned-bank-date.md rules 11, 12
test('rules 11, 12 — the cheque has its own receipt, expected on its planned date; the card keeps the other', () => {
  const { settlementId, receipts } = stay();
  const cheque = receipts.find((r) => r.ledgerKey === `settlement-${settlementId}-cheque`);
  const rest = receipts.find((r) => r.ledgerKey === `settlement-${settlementId}`);
  assert.equal(cheque.expectedCents, 50000);
  assert.equal(cheque.expectedDate, PLANNED);
  assert.equal(rest.expectedCents, 20000);
});

// specs/payments/cheque-planned-bank-date.md rules 13, 14
test('rules 13, 14 — awaited until the planned date + 7 days; a credit in a later month is « Rapproché », never a date to fix', () => {
  const { settlementId, receipts } = stay();
  const receipt = receipts.find((r) => r.ledgerKey === `settlement-${settlementId}-cheque`);
  const stateAt = (today, lines = []) => stateOfReceipt({ receipt, lines, hasProposal: false, today });
  assert.equal(stateAt(dayAt(12)).state, 'waiting');
  assert.notEqual(stateAt(dayAt(13)).state, 'waiting');
  assert.equal(stateAt(dayAt(60), [{ amountCents: 50000, settledAt: `${dayAt(40)}T08:00:00.000Z` }]).state, 'reconciled');
});

// specs/payments/cheque-planned-bank-date.md rule 15
test('rule 15 — confirming the credit writes no date on the payment; undoing it brings the cheque back as awaited', () => {
  const { id, settlementId } = stay();
  const { controller, transactions } = build();
  const ledgerKey = `settlement-${settlementId}-cheque`;
  transactions.upsertMany([credit('tx-cheque', 50000, { settledAt: `${dayAt(-1)}T08:00:00.000Z` })], { bankAccountId: 'acc-1' });
  const written = () => JSON.stringify([row(id), settlements.listFor(id)]);
  const before = written();
  const confirmed = controller.confirm({ transactionId: 'tx-cheque', allocations: [{ reservationId: id, ledgerKey, amountCents: 50000 }], user: USER });
  const lines = () => db.prepare('SELECT ledgerKey, amountCents FROM bank_reconciliation_lines WHERE transactionId = ?').all('tx-cheque');
  assert.deepEqual(lines(), [{ ledgerKey, amountCents: 50000 }], JSON.stringify(confirmed));
  assert.equal(written(), before, 'neither the stay nor its payment changed');
  controller.undo({ transactionId: 'tx-cheque', user: USER });
  assert.deepEqual(lines(), []);
  assert.equal(written(), before);
});
