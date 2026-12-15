// specs/guest-app/guest-bath-session-move.md rules 9, 10, 13 — the evening difference of a moved session paid by card: nothing moves before the payment, the order snapshot carries
// the target day, the right is judged again at the payment (a taken slot or a started session is a paid_conflict) and the staff is pushed once, once paid.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

// Every case here moves a bath session: the session is hourly-resources' own.
if (!requirePlugins(['hourly-resources'])) return;
const fx = require('./guestArrivalFixtures');

const {
  db, fakeProvider, flush, openArrival, orderRows,
} = fx;
const extraSale = require('../../../domains/reservations/utils/extraSale');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const BATH = fx.addBath({ id: 277, price: 30 });
db.prepare("UPDATE resources SET hourlyEveningStart = '19:00', hourlyEveningRate = 40, heatUpMinutes = 0, openTime = '08:00', closeTime = '22:00' WHERE id = ?").run(BATH);
fx.sell('resource', BATH);
for (let property = 9701; property <= 9720; property += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(BATH, property);

const URL = '/public/v1/guest';
const sessionsOf = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions);
const pay = (order, card) => {
  const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
};

async function withCardMove(fn) {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 'sejour.example.test', daysAhead: 3 });
  try {
    const sold = extraSale.sell(ctx.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: ctx.startDate, start: '17:00', end: '18:00', equipment: 2 }] }], { source: 'shop', now: ctx.at });
    assert.equal(sold.status, 200, JSON.stringify(sold));
    await fn({ card, ...ctx, toDate: fx.addDaysToIsoDate(ctx.startDate, 1) });
  } finally {
    db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(BATH);
    await ctx.close();
  }
}
const startCard = async (ctx) => {
  const body = { date: ctx.startDate, start: '17:00', to: '19:00', toDate: ctx.toDate };
  const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '16:00', bathShifts: [{ resourceId: BATH, ...body }] });
  assert.equal(quote.status, 200, JSON.stringify(quote.body));
  assert.ok(quote.body.data.total > 0 && quote.body.data.canCard);
  const started = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { ...body, payment: 'card', acceptedTotal: quote.body.data.total });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  return started.body.data;
};

test('rule 9 — paid: the session lands on the target day, the order is paid, one push once paid', async () => {
  await withCardMove(async (ctx) => {
    await startCard(ctx);
    const [order] = orderRows(ctx.stayId);
    assert.equal(sessionsOf(ctx.stayId)[0].start, '17:00', 'nothing moves before the payment');
    assert.equal(JSON.parse(order.linesJson || order.lines || '[]')[0].bathShifts[0].toDate, ctx.toDate);
    await flush();
    assert.equal(ctx.pushes.filter((p) => p.key === 'guest-arrival-time').length, 0);
    await pay(orderRows(ctx.stayId)[0], ctx.card);
    await flush();
    const [session] = sessionsOf(ctx.stayId);
    assert.deepEqual([session.date, session.start, session.equipment], [ctx.toDate, '19:00', 2]);
    assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
    const pushes = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.equal(pushes.length, 1);
    assert.match(pushes[0].payload.title, /^Séance déplacée/);
  });
});

test('rule 9 — the target taken meanwhile is a paid_conflict: the session stays', async () => {
  await withCardMove(async (ctx) => {
    await startCard(ctx);
    const otherId = fx.core.stay({ propertyId: 9719, startDate: ctx.toDate });
    const sold = extraSale.sell(otherId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: ctx.toDate, start: '19:00', end: '20:00' }] }], { source: 'shop', now: ctx.at });
    assert.equal(sold.status, 200, JSON.stringify(sold));
    const settled = await pay(orderRows(ctx.stayId)[0], ctx.card);
    assert.equal(orderRows(ctx.stayId)[0].status, 'paid_conflict', JSON.stringify(settled));
    assert.equal(sessionsOf(ctx.stayId)[0].start, '17:00');
  });
});
