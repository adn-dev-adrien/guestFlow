// specs/payments/cheque-planned-bank-date.md rule 30 — the activity card of the Suivi financier counts an uncredited cheque as still to come in.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  f, paymentsOf, creditCheque, chequeTender,
} = require('./chequeVisitFixture');
const occupancyModel = require('../occupancyModel');
const { createFinanceActivity } = require('../financeActivity');
const { addDaysToIsoDate } = require('../../../domains/pricing/utils/devisHelpers');

const activity = createFinanceActivity({ db: f.db, occupancy: occupancyModel.create(f.db), vatRateFor: (row) => f.bookings.vatFor(row).rate });
const planned = addDaysToIsoDate(f.DAY, 20);
const credited = addDaysToIsoDate(f.DAY, 22);
const entriesOf = (resourceId) => activity({ from: f.DAY, to: addDaysToIsoDate(f.DAY, 40), today: f.DAY })
  .find((c) => c.key === `bath-${resourceId}`).entries.map((e) => [e.date, e.revenue, e.collected, e.toCollect]);

// specs/payments/cheque-planned-bank-date.md rule 30
test('rule 30 — « à encaisser » on its planned date until credited, then collected on the credit day; the revenue unchanged', async () => {
  const resourceId = f.newResource();
  const id = f.bookEvening({ resourceId });
  await f.call('commit', { id, body: { payment: { tenders: chequeTender(12000, planned), paidAt: f.DAY } } });
  assert.deepEqual(entriesOf(resourceId), [[planned, 120, 0, 120]]);
  creditCheque(id, paymentsOf(id)[0].id, 12000, credited);
  assert.deepEqual(entriesOf(resourceId), [[credited, 120, 120, 0]]);
});
