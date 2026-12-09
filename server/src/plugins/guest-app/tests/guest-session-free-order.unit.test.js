// specs/guest-app/guest-app-bath-session-access.md rule 18 (loop December R2, guest-app-bath-demo-6a) — a 0 € order of « Mon bain » is confirmed directly and its view carries the
// session's own word for it (« Offerte » / « Complimentary », the same word as the order's status chip), so the timeline never reads « Offerte avec le séjour ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { DAY, move, startBath } = require('./bathSessionFixtures');

const GUEST = '/public/v1/guest';

test('rule 18: a free session order sends freeLabel « Offerte »', async () => {
  const ctx = await startBath();
  try {
    ctx.state.cents = { 'option:11': 0 };
    move(ctx, DAY, '19:30');
    await ctx.open();
    const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'none' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const order = (await ctx.call('GET', `${GUEST}/orders/${made.body.data.orderId}`)).body.data;
    assert.equal(order.payment, 'none');
    assert.equal(order.freeLabel, 'Offerte');
  } finally {
    await ctx.close();
  }
});

test('rule 18: a paid-on-site order carries no freeLabel', async () => {
  const ctx = await startBath();
  try {
    move(ctx, DAY, '19:30');
    await ctx.open();
    const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' });
    const order = (await ctx.call('GET', `${GUEST}/orders/${made.body.data.orderId}`)).body.data;
    assert.equal('freeLabel' in order, false);
  } finally {
    await ctx.close();
  }
});

test('rule 18: the English free order uses one word, « Complimentary », for the chip and the timeline', async () => {
  const ctx = await startBath();
  try {
    ctx.state.cents = { 'option:11': 0 };
    move(ctx, DAY, '19:30');
    await ctx.open();
    const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'none' });
    const order = (await ctx.call('GET', `${GUEST}/orders/${made.body.data.orderId}?lang=en`)).body.data;
    assert.equal(order.freeLabel, 'Complimentary');
    assert.equal(order.statusLabel, 'Complimentary');
  } finally {
    await ctx.close();
  }
});
