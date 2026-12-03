// specs/linen/bathrobe-stay-option.md §10 (H2) — a counted item (bath linen, bathrobe) is bounded by its count's own maximum
// (max(party, capacity)), never by the item's `maxQuantity` (10): a party of 13 may order its own default. Stock still applies.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, openOrdering, optionLine, seedStay, sell,
} = require('./guestOrderFixtures');

const ORDERS = '/public/v1/guest/orders';
const QUOTE = '/public/v1/guest/orders/quote';
const LINEN = addOption({ id: 821, title: 'Linge de toilette', priceType: 'per_person', price: 8, autoOptionType: 'bathroom_linen' });
const ROBE = addOption({ id: 822, title: 'Peignoir', priceType: 'per_stay', price: 5, autoOptionType: 'bathrobe' });
const CIDER = addOption({ id: 823, title: 'Cidre', price: 6 });
db.prepare('UPDATE options SET countsAsBathrobe = 1 WHERE id = ?').run(ROBE);
[LINEN, ROBE, CIDER].forEach((id) => sell('option', id));

async function withParty(party, fn) {
  const stay = seedStay({
    propertyId: 1, adults: party, start: 5, end: 9, checkedIn: 0,
  });
  const ctx = await openOrdering(stay, {});
  try {
    await fn({ stay, ...ctx });
  } finally {
    await ctx.close();
  }
}

test('a party of 13 orders its default of bathrobes and bath linen', async () => {
  await withParty(13, async ({ stay, call }) => {
    for (const id of [ROBE, LINEN]) {
      const lines = [{ kind: 'option', id, quantity: 13 }];
      const quoted = await call('POST', QUOTE, { lines });
      assert.equal(quoted.status, 200, JSON.stringify(quoted.body));
      const placed = await call('POST', ORDERS, { lines, payment: 'note' });
      assert.equal(placed.status, 200, JSON.stringify(placed.body));
      assert.ok(optionLine(stay, id));
    }
  });
});

test('a count above the party and the capacity is still refused', async () => {
  await withParty(13, async ({ call }) => {
    const placed = await call('POST', ORDERS, { lines: [{ kind: 'option', id: ROBE, quantity: 40 }], payment: 'note' });
    assert.equal(placed.status, 400, JSON.stringify(placed.body));
  });
});

test('an item with no count keeps its maxQuantity', async () => {
  await withParty(13, async ({ call }) => {
    const placed = await call('POST', ORDERS, { lines: [{ kind: 'option', id: CIDER, quantity: 11 }], payment: 'note' });
    assert.equal(placed.status, 400, JSON.stringify(placed.body));
  });
});

test('the arrival SAS lets a counted order go up to its count maximum', async () => {
  await withParty(13, async ({ call }) => {
    const { orderId } = (await call('POST', ORDERS, { lines: [{ kind: 'option', id: ROBE, quantity: 2 }], payment: 'note' })).body.data;
    const res = await call('POST', `/api/guest-app/orders/${orderId}/amend`, { lines: [{ key: `opt:${ROBE}`, quantity: 13 }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const view = res.body.ordersAtArrival.orders[0].lines[0];
    assert.equal(view.maxQuantity, 13);
  });
});
