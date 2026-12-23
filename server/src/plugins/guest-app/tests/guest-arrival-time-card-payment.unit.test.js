// specs/guest-app/guest-app-arrival-time.md rule 15, 25 — the surcharge of an early hour paid by card: nothing changes before the payment; paid → the hour is judged and
// written again with the surcharge already paid; a double webhook counts once; no longer possible → paid_conflict and a refund; abandoned or expired → the hour is
// unchanged; a second change withdraws the link of the first; the same on a platform stay.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');

const {
  db, earlyLine, fakeProvider, flush, openArrival, orderRows, row,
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

function withCard(name, fn, options = {}) {
  test(name, async () => {
    const card = fakeProvider();
    const ctx = await openArrival({ card, guestHost: 'sejour.example.test', ...options });
    try {
      await fn({ card, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

async function startCard(ctx, time = '14:00') {
  const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time });
  assert.equal(quote.body.data.canCard, true, JSON.stringify(quote.body));
  const res = await ctx.call('POST', `${URL}/arrival-time`, { time, payment: 'card', acceptedTotal: quote.body.data.total });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { ...res.body.data, total: quote.body.data.total };
}

withCard('nothing changes before the payment: the order row carries the hour, a link bills exactly the quote, the card shows « en attente de paiement »', async (ctx) => {
  const { orderId, paymentUrl, total } = await startCard(ctx);
  assert.ok(paymentUrl);
  assert.equal(row(ctx.stayId).checkInTime, '16:00');
  assert.equal(earlyLine(ctx.stayId), undefined);
  const [order] = orderRows(ctx.stayId);
  assert.deepEqual([order.id, order.status, order.payment, order.total], [orderId, 'awaiting_payment', 'card', total]);
  assert.equal(JSON.parse(order.linesJson)[0].kind, 'arrivalTime');
  assert.equal(linkOf(order).amountCents, Math.round(total * 100));
  const me = await ctx.call('GET', `${URL}/me`);
  assert.deepEqual([me.body.data.arrivalTime.state, me.body.data.arrivalTime.title], ['pending', 'Arrivée à 14 h en attente de paiement']);
  assert.equal(me.body.data.arrivalTime.pending.orderId, orderId);
  const page = await ctx.call('GET', `${URL}/orders/${orderId}`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.match(page.body.data.lines[0].label, /Arrivée anticipée · 14 h/);
  const list = await ctx.call('GET', `${URL}/orders`);
  assert.equal(list.status, 200);
});

withCard('paid: the hour is written with its surcharge already paid, the order is paid, the staff is pushed once, a second webhook changes nothing', async (ctx) => {
  const { orderId } = await startCard(ctx);
  await pay(linkOf(orderRows(ctx.stayId)[0]), ctx.card);
  assert.equal(row(ctx.stayId).checkInTime, '14:00');
  assert.equal(row(ctx.stayId).earlyArrivalDueTime, '14:00');
  assert.ok(earlyLine(ctx.stayId));
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  await flush();
  const arrivalPushes = () => ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
  assert.equal(arrivalPushes().length, 1);
  assert.match(arrivalPushes()[0].payload.body, /16 h → 14 h/);
  assert.match(arrivalPushes()[0].payload.body, /Supplément .*payé/);
  // The same payment read again: the effect is idempotent, nothing is written or pushed twice.
  const history = db.prepare('SELECT COUNT(*) AS n FROM reservation_history WHERE reservationId = ?').get(ctx.stayId).n;
  await pay(linkOf(orderRows(ctx.stayId)[0]), ctx.card);
  await flush();
  assert.equal(arrivalPushes().length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_history WHERE reservationId = ?').get(ctx.stayId).n, history);
  const me = await ctx.call('GET', `${URL}/me`);
  assert.equal(me.body.data.arrivalTime.state, 'said');
  assert.equal(me.body.data.arrivalTime.title, 'Arrivée à 14 h · départ à 10 h');
  // The order reads as paid and is no article of the stay: the arrival SAS names none, the shop consumed nothing.
  assert.equal((await ctx.call('GET', `${URL}/orders/${orderId}`)).body.data.status, 'paid');
  assert.equal(ctx.api.ordersAtArrival(ctx.stayId), null);
});

withCard('paid after the arrival was validated: paid_conflict, the hour stays, the money is owed back and the staff is told', async (ctx) => {
  const { orderId } = await startCard(ctx);
  db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(ctx.stayId);
  await pay(linkOf(orderRows(ctx.stayId)[0]), ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid_conflict');
  assert.equal(row(ctx.stayId).checkInTime, '16:00');
  assert.equal(earlyLine(ctx.stayId), undefined);
  assert.equal(JSON.parse(linkOf(orderRows(ctx.stayId)[0]).basketJson).refundOwed, true);
  await flush();
  assert.equal(ctx.pushes.filter((p) => p.key === 'guest-arrival-time').length, 0);
  assert.ok(ctx.pushes.some((p) => p.key === 'guest-orders' && /à rembourser/.test(p.payload.body)));
  assert.equal((await ctx.call('GET', `${URL}/orders/${orderId}`)).body.data.statusLabel, 'Payée · à rembourser');
});

withCard('abandoned or expired: the hour is unchanged and a late payment is a conflict', async (ctx) => {
  const first = await startCard(ctx);
  const abandoned = await ctx.call('POST', `${URL}/orders/${first.orderId}/abandon`);
  assert.equal(abandoned.status, 200, JSON.stringify(abandoned.body));
  assert.equal(abandoned.body.data.status, 'abandoned');
  assert.equal(abandoned.body.data.cartLines, undefined, 'an hour has no cart to put back');
  assert.equal(row(ctx.stayId).checkInTime, '16:00');
  const second = await startCard(ctx, '13:00');
  ctx.clock.now = new Date(ctx.clock.now.getTime() + 31 * 60 * 1000);
  ctx.api.expireOrders();
  assert.equal(orderRows(ctx.stayId).find((o) => o.id === second.orderId).status, 'expired');
  assert.equal(row(ctx.stayId).checkInTime, '16:00');
});

withCard('a new change withdraws the link of the one still awaited; the same Idempotency-Key answers the first order', async (ctx) => {
  const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
  const body = { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total };
  const key = 'arrival-key-0001';
  const call = (extra) => fetch(`${ctx.base}${URL}/arrival-time`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: ctx.cookies.value, 'Idempotency-Key': key, ...extra }, body: JSON.stringify(body),
  }).then(async (res) => ({ status: res.status, body: await res.json() }));
  const first = await call();
  const replay = await call();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(replay.body.data.orderId, first.body.data.orderId);
  assert.equal(orderRows(ctx.stayId).length, 1);
  const other = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '13:00' });
  const second = await ctx.call('POST', `${URL}/arrival-time`, { time: '13:00', payment: 'card', acceptedTotal: other.body.data.total });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const [one, two] = orderRows(ctx.stayId);
  assert.deepEqual([one.status, two.status], ['abandoned', 'awaiting_payment']);
});

withCard('a platform stay pays its early surcharge by card like a direct one', async (ctx) => {
  await startCard(ctx, '14:30');
  await pay(linkOf(orderRows(ctx.stayId)[0]), ctx.card);
  assert.equal(row(ctx.stayId).checkInTime, '14:30');
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  assert.ok(earlyLine(ctx.stayId));
}, { platform: 'booking' });

withCard('without an active provider the card is refused', async (ctx) => {
  const registry = require('../../sdk/registry');
  registry.ensure('online-payment').paymentProvider = null;
  const res = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card' });
  assert.deepEqual([res.status, res.body.error.code], [409, 'CARD_UNAVAILABLE']);
});
