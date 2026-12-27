// specs/payments/cheque-planned-bank-date.md rule 12 — a transfer naming the stay is proposed on a cheque of the same amount, never
// confirmed alone; a credit the bank calls a cheque may be.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, addReservation, dayAt, build, reset, credit } = require('./reconciliationFixture');
const settlements = require('../../../domains/payments/models/paymentSettlementsModel');

const PAID = dayAt(-10);

async function autoConfirmed(operationType) {
  reset();
  const id = addReservation({ balanceAmount: 700, balancePaid: 1, balancePaidDate: PAID });
  settlements.insert({
    reservationId: id, targetKind: 'bucket', targetKey: 'balance', paidDate: PAID, dueCents: 70000, shortfallCents: 0, shortfallKind: null,
    parts: [{ kind: 'balance', key: 'balance', amountCents: 70000 }],
    lines: [{ method: 'cheque', amountCents: 70000, plannedBankDate: dayAt(-3) }],
  });
  db.prepare("UPDATE reservations SET reservationNumber = '202611077' WHERE id = ?").run(id);
  const { controller, transactions } = build({ startDate: dayAt(-30) });
  transactions.upsertMany([credit('t', 70000, { settledAt: `${dayAt(-2)}T08:00:00.000Z`, operationType, reference: 'Reservation 202611077' })], { bankAccountId: 'acc-1' });
  const { body } = await controller.readNow({ view: 'done' });
  return body.autoConfirmed.count;
}

test('rule 12 — a transfer waits for a click, a cheque credit is confirmed', async () => {
  assert.equal(await autoConfirmed('income'), 0);
  assert.equal(await autoConfirmed('cheque'), 1);
});
