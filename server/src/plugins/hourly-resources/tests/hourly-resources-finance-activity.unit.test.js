// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 14-22 — the bath as a card of the Suivi financier: the revenue of the sessions outside a stay
// (a core sale document or the booking's own columns), the caisse interne apart, a voucher-paid part out of the revenue, refunds on their own day, what a session still
// owes, and the measure (hours, occupancy of the open hours, € per hour).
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
const cardOf = (resourceId, win = window) => activity({ ...win, today: f.DAY }).find((c) => c.key === `bath-${resourceId}`);
const newBath = () => f.newResource();
const bookOn = (resourceId, extra = {}) => f.book({ resourceId, startTime: '18:00', endTime: '20:00', ...extra });
const summed = (card, field) => Math.round(card.entries.reduce((n, e) => n + e[field], 0) * 100) / 100;
const saleIdOf = (id) => Number(f.row(id).saleRef.split(':')[1]);
const lineRefOf = (saleId) => `standalone-line:${f.db.prepare('SELECT id FROM standalone_sale_lines WHERE saleId = ?').get(saleId).id}`;

test('rule 14 — one card per resource sold by the hour that shows a planning card, named after it', () => {
  const resourceId = newBath();
  f.db.prepare("INSERT INTO resources (name, quantity, price, priceType, showsPlanningCard) VALUES ('Sauna sec', 1, 10, 'per_night', 0)").run();
  const cards = activity({ ...window, today: f.DAY });
  assert.ok(cards.some((c) => c.key === `bath-${resourceId}` && c.name === 'Bain fictif'));
  assert.ok(!cards.some((c) => c.name === 'Sauna sec'));
  assert.ok(cards.every((c) => c.order >= 10));
});

test('rules 15-16 — a session outside a stay paid by card on its document: its books are the revenue, HT cut at the frozen VAT, dated the payment day', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(12000), paidAt: f.DAY } } });
  const card = cardOf(resourceId);
  assert.deepEqual(card.entries.map((e) => [e.date, e.revenue, e.revenueHt, e.collected, e.internalCash, e.toCollect, e.nature, e.ref]),
    [[f.DAY, 120, 100, 120, 0, 0, 'Séance de bain', `/passages/${id}`]]);
});

test('rule 16 — a session paid on the booking\'s own columns (before its document) is listed once, with the frozen rate', () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  assert.deepEqual(f.bookings.recordPayment(id, { tenders: f.card(12000), paidAt: f.DAY }), { ok: true });
  const card = cardOf(resourceId);
  assert.deepEqual(card.entries.map((e) => [e.revenue, e.revenueHt, e.collected]), [[120, 100, 120]]);
});

test('rule 16 — the session on the booking plus extras on its document are added, never counted twice', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  f.bookings.recordPayment(id, { tenders: f.card(12000), paidAt: f.DAY });
  await f.call('commit', { id, body: { extras: [f.extra(f.beer, 2)], payment: { tenders: f.card(1300), paidAt: f.DAY } } });
  const card = cardOf(resourceId);
  assert.equal(summed(card, 'revenue'), 133);
  assert.equal(summed(card, 'toCollect'), 0);
});

test('rule 17 — what a session took in the caisse interne is the card\'s caisse, never its revenue', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.cash(12000, true), paidAt: f.DAY } } });
  const card = cardOf(resourceId);
  assert.deepEqual([summed(card, 'revenue'), summed(card, 'internalCash'), summed(card, 'collected')], [0, 120, 0]);
});

test('rule 17 — a mixed payment: the card part is the revenue, the cash kept in the caisse its own figure', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: [...f.card(8000), ...f.cash(4000, true)], paidAt: f.DAY } } });
  const card = cardOf(resourceId);
  assert.deepEqual([summed(card, 'revenue'), summed(card, 'internalCash')], [80, 40]);
});

test('rule 18 — the part a voucher paid is no revenue (its sale counted it), the remainder paid by card is; the session is counted in sessions and hours', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(2000), paidAt: f.DAY, shortfall: { kind: 'due' } } } });
  const saleId = saleIdOf(id);
  const open = standaloneSale.documentOf(saleId).totals.remainingCents;
  standalonePayments.record({
    saleId, paidAt: f.DAY, tenders: [{ method: 'prepaid', amountCents: open, internal: false }], receivedCents: open, allocations: [{ lineRef: lineRefOf(saleId), amountCents: open, prepaid: true }],
  });
  const card = cardOf(resourceId);
  assert.deepEqual([summed(card, 'revenue'), summed(card, 'toCollect')], [20, 0]);
  assert.equal(card.measure.units.value, 1);
  assert.equal(card.measure.volume.value, 2);
  assert.deepEqual(card.measure.notes, ['dont 1 séance payée par bon']);
});

test('rule 19 — a refund reduces the revenue on its own day; one paid from the caisse reduces the caisse', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  const visit = (await f.call('commit', { id, body: { extras: [f.extra(f.beer, 2)], payment: { tenders: [...f.card(9300), ...f.cash(4000, true)], paidAt: f.DAY } } })).body.visit;
  const lowered = (await f.call('patchLine', { id, lineId: visit.lines.find((l) => l.label === 'Bière locale').id, body: { offered: true, confirmRefund: true } })).body.visit;
  assert.equal(closeObligation(saleIdOf(id), lowered.refundObligations[0].id, 'settled').status, 200);
  const later = cardOf(resourceId, { from: '2000-01-01', to: '2099-12-31' });
  const refunds = later.entries.filter((e) => e.nature === 'Remboursement de séance');
  // The 13 € given back leave the caisse interne tender (it was the money allocated to the beer), not the books.
  assert.deepEqual(refunds.map((e) => [e.revenue, e.internalCash, e.collected]), [[0, -13, 0]]);
  assert.equal(summed(later, 'revenue'), 93, 'the caisse refund does not reduce the revenue');
});

test('rule 19 — a session settled later is attributed to the day it was settled, an unsettled one to its own day (rule 16: its whole price, paid or owed)', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(5000), paidAt: f.DAY, shortfall: { kind: 'due' } } } });
  assert.deepEqual(cardOf(resourceId).entries.map((e) => [e.date, e.revenue, e.toCollect]), [[f.DAY, 120, 70]]);
  f.setNow(`${f.NEXT_DAY}T15:00:00Z`);
  const paid = await f.call('pay', { id, body: { tenders: f.card(7000), paidAt: f.NEXT_DAY } });
  f.setNow(`${f.DAY}T15:00:00Z`);
  assert.equal(paid.code, 200);
  assert.deepEqual(cardOf(resourceId, { from: f.NEXT_DAY, to: f.NEXT_DAY }).entries.map((e) => [e.date, e.revenue, e.toCollect]), [[f.NEXT_DAY, 120, 0]]);
  assert.deepEqual(cardOf(resourceId).entries, [], 'nothing left on the session\'s own day once it is settled later');
});

test('rule 20 — what a session still owes is « à encaisser »; a no-show with nothing paid owes nothing', async () => {
  const resourceId = newBath();
  const owing = bookOn(resourceId);
  await f.call('commit', { id: owing, body: {} });
  const absent = bookOn(resourceId, { startTime: '10:00', endTime: '11:00' });
  f.db.prepare("UPDATE resource_bookings SET noShowAt = '2026-01-01T10:00:00Z' WHERE id = ?").run(absent); // date-literal-ok: only marks the no-show, nothing compares it with today
  const card = cardOf(resourceId);
  assert.equal(summed(card, 'toCollect'), 120);
  assert.equal(card.entries.length, 1);
});

test('rule 15 — a session taken during a stay is in hours, never in the revenue, and the card says so', () => {
  const resourceId = newBath();
  f.db.pragma('foreign_keys = OFF');
  f.db.prepare('INSERT INTO resource_bookings (resourceId, reservationId, date, startTime, endTime, totalPrice, paid) VALUES (?, 9999, ?, ?, ?, 80, 1)').run(resourceId, f.DAY, '10:00', '12:00');
  f.db.pragma('foreign_keys = ON');
  const card = cardOf(resourceId);
  assert.deepEqual([card.entries.length, card.measure.units.value, card.measure.volume.value], [0, 1, 2]);
  assert.deepEqual(card.measure.notes, ['dont 2 h pendant des séjours, comptées dans les logements']);
});

test('rules 21-22 — occupancy is the booked hours over the open hours, the price is the revenue over the outside hours, the caption says both', async () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  await f.call('commit', { id, body: { payment: { tenders: f.card(12000), paidAt: f.DAY } } });
  const card = cardOf(resourceId);
  assert.deepEqual(card.measure.occupancy, { rate: 0.1667, sold: 2, sellable: 12, unit: 'h' });
  assert.deepEqual(card.measure.pricePerUnit, { amount: 60, unit: 'h' });
  assert.deepEqual([card.measure.units, card.measure.volume], [{ value: 1, label: 'séance' }, { value: 2, unit: 'h', label: 'heures' }]);
  assert.equal(card.caption, '17 % occupé · 60 €/h');
});

test('rule 21 — a closed day and a closure of the establishment leave the open hours', () => {
  const resourceId = newBath();
  f.db.prepare('UPDATE resources SET closedDays = ? WHERE id = ?').run(JSON.stringify([f.DAY]), resourceId);
  assert.equal(cardOf(resourceId).measure.occupancy, null, 'no open hour, no rate');
});

test('rule 20 (review of 2026-12-07) — a session ticked « Payé » before the payment record never reached the journal: no revenue, nothing owed, its hours still count', () => {
  const resourceId = newBath();
  const id = bookOn(resourceId);
  f.db.prepare('UPDATE resource_bookings SET paid = 1, paymentRecordedAt = NULL, saleRef = NULL WHERE id = ?').run(id);
  const card = cardOf(resourceId);
  assert.deepEqual([summed(card, 'revenue'), summed(card, 'toCollect')], [0, 0]);
  assert.equal(card.measure.units.value, 1);
});
