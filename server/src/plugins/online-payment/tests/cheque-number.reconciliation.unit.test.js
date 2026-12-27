// specs/reservations/reservation-fiche-declutter.md rules 17-18 — a cheque's number in the credit's words: a sure proposal, never a confirmation alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, addReservation, TODAY, dayAt, build, reset, credit,
} = require('./reconciliationFixture');
const { expectedReceipts } = require('../reconciliation/expectedReceipts');
const { buildLedger } = require('../../../domains/reservations/utils/reservationLedger');
const { parseGroup } = require('../../../domains/pricing/utils/arrivalPaymentGroup');
const paymentLinks = require('../../../domains/payments/models/paymentLinksModel');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');

const PAID = dayAt(-10);

function stay(chequeNumber, amountCents = 70000) {
  reset();
  const id = addReservation({ balanceAmount: amountCents / 100, balancePaid: 1, balancePaidDate: PAID });
  settlements.insert({
    reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate: PAID, dueCents: amountCents, shortfallCents: 0, shortfallKind: null,
    parts: [{ kind: 'balance', key: 'balance', amountCents }],
    lines: [{ method: 'cheque', amountCents, plannedBankDate: dayAt(-3), ...(chequeNumber ? { chequeNumber } : {}) }],
  });
  return id;
}

async function proposalFor(over, chequeNumber = '1234567', amountCents = 70000) {
  const id = stay(chequeNumber, amountCents);
  const { controller, transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([credit('t', 70000, { settledAt: `${dayAt(-2)}T08:00:00.000Z`, operationType: 'cheque', ...over })], { bankAccountId: 'acc-1' });
  const { body } = await controller.readNow({ view: 'todo' });
  const items = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items);
  return { id, body, proposal: (items.find((i) => i.proposal && i.proposal.bank.transactionId === 't') || {}).proposal || null };
}

test('rule 17 — the receipt of the cheque carries the number', () => {
  const id = stay('1234567');
  const receipts = expectedReceipts({
    db, startDate: dayAt(-22), today: TODAY, buildLedger, parseGroup, listLinks: (rid) => paymentLinks.listForReservation(rid),
  }).filter((r) => r.reservationId === id && r.cheque);
  assert.deepEqual(receipts.map((r) => [r.label, r.chequeNumber]), [['Chèque n° 1234567', '1234567']]);
  const bare = stay(null);
  const without = expectedReceipts({
    db, startDate: dayAt(-22), today: TODAY, buildLedger, parseGroup, listLinks: (rid) => paymentLinks.listForReservation(rid),
  }).filter((r) => r.reservationId === bare && r.cheque);
  assert.deepEqual(without.map((r) => [r.label, r.chequeNumber]), [['Chèque', null]]);
});

test('rule 18 — the number as a whole word in the label and the exact amount: « sûr », reason named, and never confirmed alone', async () => {
  const { body, proposal } = await proposalFor({ label: 'REMISE CHEQUE 1234567 DUPONT' });
  assert.deepEqual([proposal.confidence, proposal.reason], ['sur', 'Numéro de chèque dans le libellé']);
  assert.equal(body.autoConfirmed.count, 0);
});

test('rule 18 — a number inside a longer one, or a different amount, is no proposal on the number', async () => {
  const onNumber = (p) => Boolean(p) && p.reason === 'Numéro de chèque dans le libellé';
  assert.equal(onNumber((await proposalFor({ label: 'REMISE CHEQUE 91234567 DUPONT' })).proposal), false);
  assert.equal(onNumber((await proposalFor({ label: 'REMISE CHEQUE 1234567' }, '1234567', 69000)).proposal), false);
  assert.equal(onNumber((await proposalFor({ label: 'REMISE CHEQUE 1234567' }, null)).proposal), false);
});

test('rule 18 — a credit that also names the reservation keeps the reservation number as its proposal, still offered the cheque', async () => {
  const number = '6600004321';
  const id = stay('1234567');
  db.prepare('UPDATE reservations SET reservationNumber = ? WHERE id = ?').run(number, id);
  const { controller, transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([credit('t', 70000, { settledAt: `${dayAt(-2)}T08:00:00.000Z`, operationType: 'cheque', label: `REMISE CHEQUE 1234567 ${number}` })], { bankAccountId: 'acc-1' });
  await controller.readNow({ view: 'todo' });
  const items = ['todo', 'waiting', 'done'].flatMap((view) => controller.list({ view }).body.items);
  const proposal = (items.find((i) => i.proposal && i.proposal.bank.transactionId === 't') || {}).proposal || null;
  assert.notEqual(proposal && proposal.reason, 'Numéro de chèque dans le libellé');
});
