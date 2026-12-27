// specs/guest-app/guest-app.md rule 130 (reads rule 55; loop dec3 guest-shop-3) — the count the shop offers on the bath linen is what the stay's own lines leave
// (the lodging's ceiling less the persons already served): the sheet opens on it and stops at it, and a stay served for everyone gets « Déjà prévu pour tout le monde ».
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, openOrdering, seedStay, sell,
} = require('./guestOrderFixtures');

const LINEN = addOption({ id: 3870, title: 'Linge de toilette', priceType: 'per_person', price: 8, autoOptionType: 'bathroom_linen' });
sell('option', LINEN, { maxQuantity: 20 });

const linenOf = async (ctx) => (await ctx.call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items).find((i) => i.id === LINEN && i.kind === 'option');

test('a stay with 6 of its 8 places served is offered 2: the default is what is left, never the party', async () => {
  const ctx = await openOrdering(seedStay({ propertyId: 1, adults: 4 }));
  try {
    const before = await linenOf(ctx);
    assert.deepEqual([before.count.default, before.count.max], [4, 8]);
    const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: LINEN, quantity: 6 }], payment: 'note' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const after = await linenOf(ctx);
    assert.deepEqual([after.count.default, after.count.max, after.maxQuantity], [2, 2, 2]);
    assert.equal(after.unavailableReason, undefined);
  } finally { await ctx.close(); }
});

test('a stay served for everyone gets « Déjà prévu pour tout le monde », and an order of it is an unavailable line', async () => {
  const ctx = await openOrdering(seedStay({ propertyId: 1, adults: 2 }));
  try {
    const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: LINEN, quantity: 8 }], payment: 'note' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const item = await linenOf(ctx);
    assert.equal(item.unavailableReason, 'Déjà prévu pour tout le monde');
    assert.equal(item.maxQuantity, 0);
    const quote = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: [{ kind: 'option', id: LINEN, quantity: 1 }] });
    assert.equal(quote.body.data.lines[0].unavailable, true);
    assert.equal(quote.body.data.lines[0].unavailableReason, 'Déjà prévu pour tout le monde');
  } finally { await ctx.close(); }
});
