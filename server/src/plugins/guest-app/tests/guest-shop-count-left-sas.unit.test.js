const test = require('node:test');
const assert = require('node:assert/strict');
const { addOption, openOrdering, seedStay, sell } = require('./guestOrderFixtures');
const LINEN = addOption({ id: 3871, title: 'Linge de toilette', priceType: 'per_person', price: 8, autoOptionType: 'bathroom_linen' });
const CIDER = addOption({ id: 3872, title: 'Cidre', price: 6 });
sell('option', LINEN, { maxQuantity: 20 });
sell('option', CIDER, { maxQuantity: 5 });
test('SAS: a pre-arrival linen order that serves the whole ceiling stays editable', async () => {
  const stayId = seedStay({ propertyId: 1, adults: 2, start: 5, end: 9, checkedIn: 0 });
  const ctx = await openOrdering(stayId);
  try {
    const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: LINEN, quantity: 8 }, { kind: 'option', id: CIDER, quantity: 1 }], payment: 'note' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const view = ctx.api.ordersAtArrival(stayId);
    const line = view && view.orders[0].lines.find((l) => l.key === `opt:${LINEN}`);
    const id = placed.body.data.orderId;
    const lower = await ctx.call('POST', `/api/guest-app/orders/${id}/amend`, { lines: [{ key: `opt:${LINEN}`, quantity: 6 }] });
    const cider = await ctx.call('POST', `/api/guest-app/orders/${id}/amend`, { lines: [{ key: `opt:${CIDER}`, quantity: 2 }] });
    assert.equal(lower.status, 200); assert.equal(cider.status, 200);
  } finally { await ctx.close(); }
});
