// specs/guest-app/guest-app-bath-session-access.md rule 19 and rule 27 (loop December 2 round 3, guest-app-bath-demo-d2) — an on-site order withdrawn because nothing reached the booking
// (ITEM_UNAVAILABLE, NEXT_HOUR_TAKEN) is listed by neither the staff nor the guest: the guest was told no, so no « Annulée » order appears in « Commandes ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { DAY, move, startBath } = require('./bathSessionFixtures');

const GUEST = '/public/v1/guest';

test('rule 19: an on-site order refused while writing leaves no « Annulée » line in the guest’s orders', async () => {
  const ctx = await startBath();
  try {
    move(ctx, DAY, '19:30');
    await ctx.open();
    ctx.state.failAdd = true;
    const refused = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' });
    assert.equal(refused.status, 409);
    assert.equal(ctx.db.prepare("SELECT COUNT(*) n FROM guest_orders WHERE status = 'cancelled'").get().n, 1, 'the order is withdrawn, not deleted');
    assert.deepEqual((await ctx.call('GET', `${GUEST}/orders`)).body.data.orders, []);
    ctx.state.failAdd = false;
    await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' });
    assert.equal((await ctx.call('GET', `${GUEST}/orders`)).body.data.orders.length, 1, 'a standing order is still listed');
  } finally {
    await ctx.close();
  }
});
