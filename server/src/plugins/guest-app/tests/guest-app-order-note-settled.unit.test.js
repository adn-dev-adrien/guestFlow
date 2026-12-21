// specs/guest-app/guest-app.md rule 76 (loop December 2 round 3, guest-app-stay-d2) and sas/arrival-sas-rework.md rule 35 — an order collected at the departure
// reads « Réglée » once « Régler ma note » settled its sale lines (or the end-of-stay complement is collected), like an arrival-collected one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestOrderFixtures');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const reservations = require('../../../domains/reservations/models/reservationsModel');

const {
  addOption, db, fakeProvider, openOrdering, seedStay, sell,
} = fx;
const URL = '/public/v1/guest';
const CIDER = addOption({ id: 9991, title: 'Cidre', price: 6 });
sell('option', CIDER);

async function payNote(call, card, stayId) {
  await call('POST', `${URL}/note/pay`);
  const link = db.prepare('SELECT * FROM payment_links WHERE reservationId = ? ORDER BY id DESC').get(stayId);
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
}
// The arrival day's window opens at noon (Paris) and ends a session opened before it (rule 4): these sessions open at a fixed hour past it, never at the wall clock's.
const arrivalAfternoon = () => new Date(`${fx.isoPlus(0)}T13:30:00Z`);
const listOf = async (call) => (await call('GET', `${URL}/orders`)).body.data.orders.map((o) => [o.id, o.statusLabel]);

test('rule 76: after « Régler ma note », the arrival-collected and the departure-collected order both read « Réglée »', async () => {
  const stayId = seedStay({ start: 0, end: 3, checkedIn: 0 });
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test', now: arrivalAfternoon() });
  try {
    const a = (await ctx.call('POST', `${URL}/orders`, { lines: [{ kind: 'option', id: CIDER, quantity: 1 }], payment: 'note' })).body.data;
    reservations.commitArrivalSas(stayId, { complementSettled: false, complementPending: true });
    db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(stayId);
    tick(ctx);
    const b = (await ctx.call('POST', `${URL}/orders`, { lines: [{ kind: 'option', id: CIDER, quantity: 2 }], payment: 'note' })).body.data;
    const before = Object.fromEntries(await listOf(ctx.call));
    assert.equal(before[b.orderId], 'Sur votre note');
    tick(ctx);
    await payNote(ctx.call, card, stayId);
    const after = Object.fromEntries(await listOf(ctx.call));
    assert.equal(after[a.orderId], 'Réglée');
    assert.equal(after[b.orderId], 'Réglée');
    const detail = (await ctx.call('GET', `${URL}/orders/${b.orderId}`)).body.data;
    assert.equal(detail.onSiteLabel, 'Réglée');
  } finally {
    await ctx.close();
  }
});

test('rule 76: a departure order stays « Sur votre note » while nothing settled it, « Réglée » once the end-of-stay complement is collected', async () => {
  const stayId = seedStay({ start: -1, end: 2, checkedIn: 1 });
  const ctx = await openOrdering(stayId, { card: fakeProvider(), guestHost: 'sejour.example.test' });
  try {
    const b = (await ctx.call('POST', `${URL}/orders`, { lines: [{ kind: 'option', id: CIDER, quantity: 1 }], payment: 'note' })).body.data;
    assert.equal((await ctx.call('GET', `${URL}/orders/${b.orderId}`)).body.data.statusLabel, 'Sur votre note');
    db.prepare('UPDATE reservations SET endOfStayComplementPaid = 1 WHERE id = ?').run(stayId);
    assert.equal((await ctx.call('GET', `${URL}/orders/${b.orderId}`)).body.data.statusLabel, 'Réglée');
  } finally {
    await ctx.close();
  }
});

const BREAKFAST = addOption({
  id: 9992, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 9, autoOptionType: 'breakfast', breakfastTime: '23:59', showsPlanningCard: 1,
});
sell('option', BREAKFAST, { maxQuantity: 20 });
// The API's clock is fixed per test: each step moves it on, so « minted after the order » is judged on distinct moments.
const tick = (ctx) => { ctx.clock.now = new Date(ctx.clock.now.getTime() + 60 * 1000); };
const arrivalDone = (stayId) => {
  reservations.commitArrivalSas(stayId, { complementSettled: true, complementPending: false });
  db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(stayId);
};
const breakfast = (day) => ({ lines: [{ kind: 'breakfast', id: BREAKFAST, mornings: [fx.isoPlus(day)], time: '08:30', persons: 2 }], payment: 'note' });

test('rule 76 (joined breakfast): two breakfasts joining one sale line, then one paid note → both « Réglée »', async () => {
  const stayId = seedStay({ start: 0, end: 4, checkedIn: 0 });
  arrivalDone(stayId);
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test', now: arrivalAfternoon() });
  try {
    const first = (await ctx.call('POST', `${URL}/orders`, breakfast(2))).body.data;
    tick(ctx);
    const second = (await ctx.call('POST', `${URL}/orders`, breakfast(3))).body.data;
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stayId, BREAKFAST).n, 1, 'one joined line');
    tick(ctx);
    await payNote(ctx.call, card, stayId);
    const after = Object.fromEntries(await listOf(ctx.call));
    assert.equal(after[first.orderId], 'Réglée');
    assert.equal(after[second.orderId], 'Réglée');
  } finally {
    await ctx.close();
  }
});

test('rule 76 (joined breakfast): an order placed after a paid note stays « Sur votre note » until the next payment; the first stays « Réglée »', async () => {
  const stayId = seedStay({ start: 0, end: 4, checkedIn: 0 });
  arrivalDone(stayId);
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test', now: arrivalAfternoon() });
  try {
    const first = (await ctx.call('POST', `${URL}/orders`, breakfast(2))).body.data;
    tick(ctx);
    await payNote(ctx.call, card, stayId);
    tick(ctx);
    const second = (await ctx.call('POST', `${URL}/orders`, breakfast(3))).body.data;
    let now = Object.fromEntries(await listOf(ctx.call));
    assert.equal(now[first.orderId], 'Réglée');
    assert.equal(now[second.orderId], 'Sur votre note');
    tick(ctx);
    await payNote(ctx.call, card, stayId);
    now = Object.fromEntries(await listOf(ctx.call));
    assert.equal(now[first.orderId], 'Réglée');
    assert.equal(now[second.orderId], 'Réglée');
  } finally {
    await ctx.close();
  }
});
