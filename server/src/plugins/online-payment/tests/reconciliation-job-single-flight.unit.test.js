// specs/accounting/reconciliation-assisted-matching.md rule 21 — two overlapping runs (the 8:00 job and the morning event) read once:
// the second one must not overwrite the « N rapprochements automatiques » banner of the first with a count of 0.
const test = require('node:test');
const assert = require('node:assert/strict');
const { addReservation, credit, build, reset, row, dayAt } = require('./reconciliationFixture');

test.beforeEach(() => { reset(); });

test('rule 21 — a run started while another runs joins it: one read, the banner keeps its count', async () => {
  const id = addReservation({
    platform: 'Booking', platformGrossAmount: 460, platformPayoutAmount: 400, platformCommissionAmount: 60, finalPrice: 460,
    balanceAmount: 460, depositAmount: 0, balanceDueDate: dayAt(-13),
  });
  let reads = 0;
  const { controller, transactions } = build({ read: async () => { reads += 1; await new Promise((resolve) => setTimeout(resolve, 20)); return { ok: true }; } });
  transactions.upsertMany([credit('p', 40000, { settledAt: `${dayAt(-11)}T09:00:00.000Z`, counterpartyName: 'BOOKING.COM B.V.', reference: 'NO.Z/ID.9' })], { bankAccountId: 'acc-1' });
  await Promise.all([controller.runJob(), controller.runJob()]);
  assert.equal(reads, 1);
  assert.equal(row(id).balancePaid, 1);
  assert.equal(controller.list({ view: 'done' }).body.autoConfirmed.count, 1);
  await controller.runJob();
  assert.equal(reads, 2, 'a later run is a new read');
});
