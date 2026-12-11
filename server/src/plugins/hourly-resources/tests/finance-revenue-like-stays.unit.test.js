// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 16 and 20 (amended 2026-12-11) — the bath counts like a logement: a session's revenue is
// its price on the books, paid or still owed; `collected` is what was paid on the books, `toCollect` what is still owed; the caisse and a voucher stay out.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./visitFixture');
const standalonePayments = require('../../../models/standalonePaymentsModel');
const standaloneSale = require('../../../utils/standaloneSale');
const occupancyModel = require('../occupancyModel');
const { createFinanceActivity } = require('../financeActivity');

const activity = createFinanceActivity({ db: f.db, occupancy: occupancyModel.create(f.db) });
const window = { from: f.DAY, to: f.DAY };
const cardOf = (resourceId) => activity({ ...window, today: f.DAY }).find((c) => c.key === `bath-${resourceId}`);
const bookOn = (resourceId, extra = {}) => f.book({ resourceId, startTime: '18:00', endTime: '20:00', ...extra });
const figures = (card) => card.entries.map((e) => [e.revenue, e.revenueHt, e.collected, e.toCollect, e.internalCash]);
const saleIdOf = (id) => Number(f.row(id).saleRef.split(':')[1]);

test('rule 16 — an unpaid session counts in the revenue at its full price: revenue = toCollect = price, nothing collected, HT cut at the document VAT', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: {} });
  assert.deepEqual(figures(cardOf(resourceId)), [[120, 100, 0, 120, 0]]);
});

test('rule 16 — a partly paid session: revenue is the whole price, collected what was paid, toCollect the rest, HT on the whole', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(5000), paidAt: f.DAY, shortfall: { kind: 'due' } } } });
  const [entry] = cardOf(resourceId).entries;
  assert.deepEqual([entry.revenue, entry.collected, entry.toCollect, entry.revenueHt], [120, 50, 70, 100]);
  assert.equal(entry.revenue, entry.collected + entry.toCollect);
});

test('rule 16 — the share a voucher paid stays out of the revenue, the part still owed comes in', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(2000), paidAt: f.DAY, shortfall: { kind: 'due' } } } });
  const saleId = saleIdOf(id);
  const lineRef = `standalone-line:${f.db.prepare('SELECT id FROM standalone_sale_lines WHERE saleId = ?').get(saleId).id}`;
  const prepaid = 5000;
  standalonePayments.record({
    saleId, paidAt: f.DAY, tenders: [{ method: 'prepaid', amountCents: prepaid, internal: false }], receivedCents: prepaid, allocations: [{ lineRef, amountCents: prepaid, prepaid: true }],
  });
  const owed = standaloneSale.documentOf(saleId).totals.remainingCents / 100;
  assert.deepEqual(figures(cardOf(resourceId)).map(([revenue, , collected, toCollect]) => [revenue, collected, toCollect]), [[20 + owed, 20, owed]]);
});

test('rule 16 — the share kept in the caisse interne stays out of the revenue, the owed part comes in', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: [...f.card(5000), ...f.cash(3000, true)], paidAt: f.DAY, shortfall: { kind: 'due' } } } });
  const [entry] = cardOf(resourceId).entries;
  assert.deepEqual([entry.revenue, entry.collected, entry.internalCash], [entry.collected + entry.toCollect, 50, 30]);
  assert.ok(entry.toCollect > 0);
});

test('rule 20 — a cancelled session owes nothing and adds no revenue', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: {} });
  f.db.prepare("UPDATE standalone_sales SET status = 'cancelled' WHERE id = ?").run(saleIdOf(id));
  assert.deepEqual(cardOf(resourceId).entries, []);
});

test('rule 20 — a no-show with nothing paid owes nothing and adds no revenue', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  f.db.prepare("UPDATE resource_bookings SET noShowAt = '2026-01-01T10:00:00Z' WHERE id = ?").run(id); // date-literal-ok: only marks the no-show, nothing compares it with today
  assert.deepEqual(cardOf(resourceId).entries, []);
});

test('rule 16 — a refund after the sale lowers the revenue; the money given back is not owed again', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(12000), paidAt: f.DAY } } });
  const saleId = saleIdOf(id);
  const lineRef = `standalone-line:${f.db.prepare('SELECT id FROM standalone_sale_lines WHERE saleId = ?').get(saleId).id}`;
  standalonePayments.recordRefund({ saleId, obligationId: 1, at: f.DAY, rows: [{ lineRef, amountCents: 3000, internal: false }] });
  const entries = cardOf(resourceId).entries;
  assert.equal(entries.reduce((n, e) => n + e.toCollect, 0), 0);
  assert.equal(entries.reduce((n, e) => n + e.revenue, 0), 90);
});
