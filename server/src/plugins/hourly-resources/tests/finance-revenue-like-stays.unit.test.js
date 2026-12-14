// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 16 and 20 (amended 2026-12-11) — the bath counts like a logement: a session's revenue is
// its price on the books, paid or still owed; `collected` is what was paid on the books, `toCollect` what is still owed; the caisse and a voucher stay out.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./visitFixture');
const standalonePayments = require('../../../domains/payments/models/standalonePaymentsModel');
const standaloneSale = require('../../../domains/payments/utils/standaloneSale');
const { closeObligation } = require('../../../domains/payments/utils/standaloneSaleLinks');
const occupancyModel = require('../occupancyModel');
const { createFinanceActivity } = require('../financeActivity');

const activity = createFinanceActivity({ db: f.db, occupancy: occupancyModel.create(f.db), vatRateFor: (row) => f.bookings.vatFor(row).rate });
const window = { from: f.DAY, to: f.DAY };
const cardOf = (resourceId) => activity({ ...window, today: f.DAY }).find((c) => c.key === `bath-${resourceId}`);
const bookOn = (resourceId, extra = {}) => f.book({ resourceId, startTime: '18:00', endTime: '20:00', ...extra });
const figures = (card) => card.entries.map((e) => [e.revenue, e.revenueHt, e.collected, e.toCollect, e.internalCash]);
const saleIdOf = (id) => Number(f.row(id).saleRef.split(':')[1]);
// The wide window: a refund is dated the day it is given back (today), not the session's day.
const wholeCard = (resourceId) => activity({ from: '2000-01-01', to: '2099-12-31', today: f.DAY }).find((c) => c.key === `bath-${resourceId}`);
const totalOf = (card, field) => Math.round(card.entries.reduce((n, e) => n + e[field], 0) * 100) / 100;
const beerOf = (visit) => visit.lines.find((line) => line.label === 'Bière locale');
// The real path of a refund: the beer is offered after it was paid (confirmed), then the register row is marked refunded.
async function refundTheBeer(id, visit) {
  const lowered = (await f.call('patchLine', { id, lineId: beerOf(visit).id, body: { offered: true, confirmRefund: true } })).body.visit;
  assert.equal(closeObligation(saleIdOf(id), lowered.refundObligations[0].id, 'settled').status, 200);
}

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
  assert.deepEqual([entry.revenue, entry.collected, entry.toCollect, entry.internalCash], [90, 50, 40, 30]);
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
  const visit = (await f.call('commit', { id, body: { extras: [f.extra(f.beer, 2)], payment: { tenders: f.card(13300), paidAt: f.DAY } } })).body.visit;
  await refundTheBeer(id, visit);
  const card = wholeCard(resourceId);
  assert.equal(totalOf(card, 'toCollect'), 0);
  assert.equal(totalOf(card, 'revenue'), 120);
});

test('rule 16 — refunded, then a new line owed: the owed amount is « à encaisser » and in the revenue, the session is not settled', async () => {
  const resourceId = f.newResource();
  const id = bookOn(resourceId);
  const visit = (await f.call('commit', { id, body: { extras: [f.extra(f.beer, 2)], payment: { tenders: f.card(13300), paidAt: f.DAY } } })).body.visit;
  await refundTheBeer(id, visit);
  await f.call('commit', { id, body: { extras: [f.extra(f.beer, 1)] } });
  const card = wholeCard(resourceId);
  const [sale] = card.entries.filter((e) => e.nature === 'Séance de bain');
  assert.deepEqual([sale.toCollect, sale.date], [6.5, f.DAY], 'owed again: dated the session\'s own day, not the payment day');
  assert.equal(totalOf(card, 'toCollect'), 6.5);
  assert.equal(totalOf(card, 'revenue'), 126.5, 'the beer given back is out of the revenue, the new one in');
});

test('rule 16 — an unvalidated session (no document, nothing paid): HT is cut at the rate in force, not left equal to the TTC', () => {
  const resourceId = f.newResource();
  bookOn(resourceId);
  assert.deepEqual(figures(cardOf(resourceId)), [[120, 100, 0, 120, 0]]);
});
