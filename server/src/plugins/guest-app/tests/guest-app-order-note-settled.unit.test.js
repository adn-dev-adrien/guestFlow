// specs/guest-app/guest-app.md rule 76 (loop December 2 round 3, guest-app-stay-d2) and sas/arrival-sas-rework.md rule 35 — an order collected at the departure
// reads « Réglée » once « Régler ma note » settled its sale lines (or the end-of-stay complement is collected), like an arrival-collected one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestOrderFixtures');
const { processPaidLink } = require('../../../utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../utils/paymentEffectDeps');
const paymentLinksModel = require('../../../models/paymentLinksModel');
const reservations = require('../../../models/reservationsModel');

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
const listOf = async (call) => (await call('GET', `${URL}/orders`)).body.data.orders.map((o) => [o.id, o.statusLabel]);

test('rule 76: after « Régler ma note », the arrival-collected and the departure-collected order both read « Réglée »', async () => {
  const stayId = seedStay({ start: 0, end: 3, checkedIn: 0 });
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test' });
  try {
    const a = (await ctx.call('POST', `${URL}/orders`, { lines: [{ kind: 'option', id: CIDER, quantity: 1 }], payment: 'note' })).body.data;
    reservations.commitArrivalSas(stayId, { complementSettled: false, complementPending: true });
    db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(stayId);
    const b = (await ctx.call('POST', `${URL}/orders`, { lines: [{ kind: 'option', id: CIDER, quantity: 2 }], payment: 'note' })).body.data;
    const before = Object.fromEntries(await listOf(ctx.call));
    assert.equal(before[b.orderId], 'Sur votre note');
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
