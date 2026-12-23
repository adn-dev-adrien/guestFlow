// specs/guest-app/guest-app-arrival-time.md rule 15 — a `guest_orders` row of kind `arrivalTime` sells no article: no reader of the orders' lines (the staff's list, the planning
// cards, the arrival SAS, the stock, the shop's consumption, the labels) takes it for one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const labels = require('../orderLabels');

const {
  db, fakeProvider, openArrival, orderRows,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';

test('a paid and a pending arrival order are read by no list of articles', async () => {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 'sejour.example.test' });
  try {
    const shopBefore = (await ctx.call('GET', `${URL}/shop`)).body.data;
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    const first = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(orderRows(ctx.stayId)[0].paymentLinkId);
    card.pay(link.providerLinkId);
    await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: 'pay_r', paidAt: new Date().toISOString() },
    });
    const other = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '13:00' });
    await ctx.call('POST', `${URL}/arrival-time`, { time: '13:00', payment: 'card', acceptedTotal: other.body.data.total });
    assert.deepEqual(orderRows(ctx.stayId).map((o) => o.status), ['paid', 'awaiting_payment']);
    assert.equal(first.status, 200);

    const staff = async (path) => (await fetch(`${ctx.base}/api/guest-app${path}`)).json();
    assert.deepEqual((await staff('/orders?all=1')).orders, [], 'the staff’s list');
    const cards = await staff(`/planning/order-cards?from=${ctx.startDate}&to=${fx.addDaysToIsoDate(ctx.startDate, 3)}`);
    assert.deepEqual(JSON.stringify(cards).includes('Arrivée'), false, 'the planning’s cards');
    assert.equal(ctx.api.ordersAtArrival(ctx.stayId), null, 'the arrival SAS');
    const shopAfter = (await ctx.call('GET', `${URL}/shop`)).body.data;
    assert.deepEqual(shopAfter.categories, shopBefore.categories, 'the shop’s consumption and stock');
    const mine = (await ctx.call('GET', `${URL}/orders`)).body.data.orders;
    assert.equal(mine.length, 2, 'the guest’s own list shows them');
    assert.match(mine[0].lines[0].label, /Arrivée anticipée · 13 h/);
    assert.equal(mine[0].lines[0].totalLabel.length > 0, true);
  } finally { await ctx.close(); }
});

test('the labels of an arrival line, the staff push of an arrival order and the hour in English', () => {
  const line = { kind: 'arrivalTime', time: '14:30', bathShifts: [{ start: '17:00', to: '18:00' }] };
  assert.equal(labels.lineLabel(line), 'Arrivée à 14 h 30 · bain 17 h → 18 h');
  assert.equal(labels.lineLabel({ kind: 'arrivalTime', time: '14:00' }, 'en'), 'Arrival at 14:00');
  assert.equal(labels.unitLabel({ kind: 'arrivalTime', time: '14:00' }), 'Arrivée à 14 h');
  const push = labels.pushText({ lines: [line], payment: 'card', collectAt: 'arrival' }, { lodging: 'La Granja', firstName: 'Claire' });
  assert.match(push, /Arrivée à 14 h 30/);
});
