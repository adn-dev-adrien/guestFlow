// specs/guest-app/guest-app-bath-session-access.md rule 23 (loop December R1, guest-app-bath-demo-5; bath = lodging, guest-app rule 35) — a card order paid after its delivery time has passed moves to the next
// delivery time of the session and says so, like a stay's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { livePlugins, paris } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

const GUEST = '/public/v1/guest';

test('rule 23: a card order paid after its delivery time moves to the next time, and the order says it moved', async () => {
  const ctx = await startBath();
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  try {
    move(ctx, DAY, '19:00');
    await ctx.open();
    const asked = paris(DAY, '19:30').toISOString();
    const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 1 }], deliverAt: asked, payment: 'card' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    move(ctx, DAY, '19:20');
    const paid = ctx.api.orderPaid({ reservationId: null, ref: String(made.body.data.orderId), linkId: 1, amountCents: 600, paidDate: DAY, paidAt: `${DAY}T17:20:00Z`, providerPaymentId: 'p1' });
    assert.equal(paid.effect, 'guest-order-paid');
    const order = (await ctx.call('GET', `${GUEST}/orders/${made.body.data.orderId}`)).body.data;
    assert.equal(order.deliverAt, paris(DAY, '20:00').toISOString(), 'the time already past is not kept');
    assert.ok((order.notices || []).some((n) => /décalée/.test(n)), 'the guest is told it moved, once');
    assert.equal(order.promise, null, 'the moved notice states the new time: no second sentence');
    assert.equal('movedNotice' in order, false);
    assert.deepEqual(order.notices, ['Livraison décalée']);
    assert.match(order.deliveryLabel.replace(/\s/g, ' '), /20 h/);
  } finally {
    restore();
    await ctx.close();
  }
});

test('rule 23: a card order paid before its delivery time keeps it, with no notice', async () => {
  const ctx = await startBath();
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  try {
    move(ctx, DAY, '19:05');
    await ctx.open();
    const asked = paris(DAY, '20:00').toISOString();
    const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 1 }], deliverAt: asked, payment: 'card' });
    move(ctx, DAY, '19:10');
    ctx.api.orderPaid({ reservationId: null, ref: String(made.body.data.orderId), linkId: 1, amountCents: 600, paidDate: DAY, paidAt: `${DAY}T17:10:00Z`, providerPaymentId: 'p1' });
    const order = (await ctx.call('GET', `${GUEST}/orders/${made.body.data.orderId}`)).body.data;
    assert.equal(order.deliverAt, asked);
    assert.equal('movedNotice' in order, false);
    assert.ok(order.promise, 'an order not moved keeps its promise');
  } finally {
    restore();
    await ctx.close();
  }
});
