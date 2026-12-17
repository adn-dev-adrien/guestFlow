// specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 34 (audit 2026-12-17) — a refund Mollie makes is an entry of its own on the day it was first
// seen: the link keeps the gross on its payment day, so a month already exported re-exports unchanged, and the clearing account closes with the refund.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSplitsModel } = require('../reconciliation/molliePaymentSplits');
const { upV11 } = require('../reconciliation/schema');
const { create: createJournalLines } = require('../../../domains/finance/utils/accounting/journalLines');
const { optionalPlugin, skipWithout } = require('../../sdk/testing');
const { db, dayAt, build, reset, paidStay } = require('./mollieFixture');

test.beforeEach(() => { reset(); });

const START = dayAt(-140);
const window = (from, to) => ({ from: dayAt(from), to: dayAt(to) });
const at = (daysAgo) => new Date(`${dayAt(-daysAgo)}T10:00:00Z`);
const shape = (entries) => entries.map((e) => [e.kind, e.date, e.amountCents]);

test('rule 34 — a refund seen after the month was exported leaves that month as sent and books on its own day', () => {
  const { link, paidDay } = paidStay({ cents: 50000, daysAgo: 30 });
  const { controller } = build({ startDate: START });
  const sentMonth = shape(controller.journal(window(-31, -28)).entries);
  assert.deepEqual(sentMonth, [['link', paidDay, 50000]]);
  createSplitsModel(db).setRefunded('link', String(link.id), 10000, at(5));
  assert.deepEqual(shape(controller.journal(window(-31, -28)).entries), sentMonth, 're-export of the paid month: byte-identical');
  const later = controller.journal(window(-10, 0));
  assert.deepEqual(shape(later.entries), [['refund', dayAt(-5), 10000]]);
  assert.equal(controller.journal(window(-31, 0)).clearing.balanceCents, 40000, 'the clearing keeps what Mollie still owes: 500 − 100');
});

test('rule 34 — a second refund is dated on its own day; the day of the first is never moved', () => {
  const { link } = paidStay({ cents: 50000, daysAgo: 30 });
  const { controller } = build({ startDate: START });
  const splits = createSplitsModel(db);
  splits.setRefunded('link', String(link.id), 10000, at(5));
  splits.setRefunded('link', String(link.id), 10000, at(3));
  splits.setRefunded('link', String(link.id), 15000, at(2));
  assert.deepEqual(shape(controller.journal(window(-10, 0)).entries), [['refund', dayAt(-5), 10000], ['refund', dayAt(-2), 5000]]);
});

test('rule 34 — a refund stored before it was dated stays netted off the link on its payment day (a month already exported keeps its cents)', () => {
  const { link, paidDay } = paidStay({ cents: 50000, daysAgo: 30 });
  const { controller } = build({ startDate: START });
  upV11(db);
  db.prepare("UPDATE mollie_payment_splits SET refundedCents = 10000 WHERE sourceType = 'link' AND sourceKey = ?").run(String(link.id));
  assert.deepEqual(shape(controller.journal(window(-31, 0)).entries), [['link', paidDay, 40000]]);
});

test('rule 34 — the refund entry is balanced: customer debit, Mollie clearing credit', { skip: skipWithout(['accounting-export']) }, () => {
  const accountPlan = optionalPlugin(() => require('../../accounting-export/accountPlan'));
  const { entryLines } = createJournalLines({ accountPlan });
  const lines = entryLines({ direction: 'mollie', mollieKind: 'refund', amount: 100, mollieAccounts: { clearing: '46720000' } });
  assert.deepEqual(lines.map((l) => [l.role, l.side, l.amountCents]), [['customer', 'debit', 10000], ['mollieClearing', 'credit', 10000]]);
});
