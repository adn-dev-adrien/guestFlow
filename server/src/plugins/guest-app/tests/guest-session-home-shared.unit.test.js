// specs/guest-app/guest-app-bath-session-access.md rule 9bis — « Mon bain » is drawn by the lodgings' home, which reads « En cours » from `GET /orders` (`inProgress`, `promise`)
// and the booklet strip from `GET /booklet`; the published-booklet shape itself is covered by guest-session-booklet.unit.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { paris } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

async function withBath(fn) {
  const ctx = await startBath();
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const GUEST = '/public/v1/guest';

test('rule 9bis: the session’s orders list carries what « En cours » reads — inProgress and the promise — for an order not yet delivered', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 2 }], deliverAt: paris(DAY, '20:00').toISOString(), payment: 'note' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const list = await ctx.call('GET', `${GUEST}/orders`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const [order] = list.body.data.orders;
  assert.equal(order.id, made.body.data.orderId);
  assert.equal(order.inProgress, true);
  assert.equal(typeof order.promise, 'string');
  assert.ok(order.statusLabel);
}));

test('rule 9bis: with « Infos pratiques » off (nothing published) the session’s booklet is refused MODULE_OFF, so the home draws no strip', () => withBath(async (ctx) => {
  await ctx.open();
  const index = await ctx.call('GET', `${GUEST}/booklet`);
  assert.deepEqual([index.status, index.body.error.code], [404, 'MODULE_OFF']);
}));
