// specs/guest-app/guest-app-arrival-time.md rule 47 (rule 15) — an hour paid by card after the fiche already holds that very hour is no longer possible:
// paid_conflict, « Payée · à rembourser », the staff is pushed, the answer is not recorded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');

const {
  db, fakeProvider, flush, openArrival, orderRows, row,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';
const linkOf = (order) => db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
const pay = (link, card) => {
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
};

test('paid after the fiche already holds the hour: paid_conflict, à rembourser, staff pushed, answer not recorded', async () => {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 'sejour.example.test' });
  try {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    const res = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    db.prepare("UPDATE reservations SET checkInTime = '14:00' WHERE id = ?").run(ctx.stayId);
    await pay(linkOf(orderRows(ctx.stayId)[0]), card);
    await flush();
    const order = orderRows(ctx.stayId)[0];
    assert.equal(order.status, 'paid_conflict');
    assert.equal(JSON.parse(linkOf(order).basketJson).refundOwed, true);
    assert.equal(row(ctx.stayId).checkInTime, '14:00');
    assert.equal(ctx.pushes.filter((p) => p.key === 'guest-arrival-time').length, 0);
    assert.ok(ctx.pushes.some((p) => p.key === 'guest-orders' && /à rembourser/.test(p.payload.body)));
    assert.equal((await ctx.call('GET', `${URL}/orders/${order.id}`)).body.data.statusLabel, 'Payée · à rembourser');
  } finally {
    await ctx.close();
  }
});
