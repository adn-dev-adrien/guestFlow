// specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 34 — a refund Mollie cancelled (or that failed) lowers the refunded amount:
// the latest dated refund gives it back, so the journal never books more refund than Mollie made.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSplitsModel } = require('../reconciliation/molliePaymentSplits');
const { db, dayAt, build, reset, paidStay } = require('./mollieFixture');

test.beforeEach(() => { reset(); });

const at = (daysAgo) => new Date(`${dayAt(-daysAgo)}T10:00:00Z`);
const shape = (entries) => entries.map((e) => [e.kind, e.date, e.amountCents]);

test('rule 34 — a cancelled refund leaves the journal: the latest dated refund shrinks, then goes', () => {
  const { link } = paidStay({ cents: 50000, daysAgo: 30 });
  const { controller } = build({ startDate: dayAt(-140) });
  const splits = createSplitsModel(db);
  splits.setRefunded('link', String(link.id), 10000, at(5));
  splits.setRefunded('link', String(link.id), 15000, at(3));
  splits.setRefunded('link', String(link.id), 12000, at(2));
  assert.deepEqual(shape(controller.journal({ from: dayAt(-10), to: dayAt(0) }).entries), [['refund', dayAt(-5), 10000], ['refund', dayAt(-3), 2000]]);
  splits.setRefunded('link', String(link.id), 0, at(1));
  assert.deepEqual(shape(controller.journal({ from: dayAt(-10), to: dayAt(0) }).entries), []);
});
