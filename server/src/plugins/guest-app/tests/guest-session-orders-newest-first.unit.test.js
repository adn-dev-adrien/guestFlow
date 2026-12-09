// specs/guest-app/guest-app-bath-session-access.md rule 22 (loop December R1, guest-app-bath-demo-2) — « Mon bain » lists its orders newest first, like a stay and the demo: the home's
// « Commandes en cours » is the latest order.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DAY, move, startBath } = require('./bathSessionFixtures');

const GUEST = '/public/v1/guest';

test('rule 22: the orders of the session come newest first', async () => {
  const ctx = await startBath();
  try {
    move(ctx, DAY, '19:30');
    await ctx.open();
    await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' });
    await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 2 }], payment: 'note' });
    const list = (await ctx.call('GET', `${GUEST}/orders`)).body.data.orders;
    assert.deepEqual(list.map((o) => o.total), [28, 14]);
  } finally {
    await ctx.close();
  }
});
