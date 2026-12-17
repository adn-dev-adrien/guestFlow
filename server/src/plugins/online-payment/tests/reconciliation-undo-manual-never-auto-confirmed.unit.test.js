// specs/accounting/reconciliation-assisted-matching.md rule 21 — what the operator took back, auto or manual, is never confirmed again by the server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, USER, addReservation, credit, build, reset, row, dayAt } = require('./reconciliationFixture');

test.beforeEach(() => { reset(); });

test('rule 21 — a manual confirmation the operator undoes is not auto-confirmed by the next run', async () => {
  const id = addReservation({
    platform: 'Booking', platformGrossAmount: 460, platformPayoutAmount: 400, platformCommissionAmount: 60, finalPrice: 460,
    balanceAmount: 460, depositAmount: 0, balanceDueDate: dayAt(-13),
  });
  const { controller, transactions } = build();
  transactions.upsertMany([credit('p', 40000, { settledAt: `${dayAt(-11)}T09:00:00.000Z`, counterpartyName: 'BOOKING.COM B.V.', reference: 'NO.Z/ID.9' })], { bankAccountId: 'acc-1' });
  controller.confirm({ transactionId: 'p', allocations: [{ reservationId: id, ledgerKey: 'balance', amountCents: 40000 }], user: USER });
  assert.equal(row(id).balancePaid, 1);
  controller.undo({ transactionId: 'p', user: USER });
  assert.equal(row(id).balancePaid, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bank_reconciliation_discards').get().n, 1, 'the undone pair is discarded');
  await controller.runJob();
  assert.equal(row(id).balancePaid, 0, 'not confirmed again by the server');
});
