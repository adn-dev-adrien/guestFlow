// specs/guest-app/guest-app.md rule 115 — the end-of-stay cleaning is sold once: a stay that already carries it reads
// « Déjà prévu pour votre séjour » in the shop and its order is refused; another stay buys it at its lodging's price.
const test = require('node:test');
const assert = require('node:assert/strict');

const { addOption, db, openOrdering, seedStay, sell } = require('./guestOrderFixtures');

const SHOP = '/public/v1/guest/shop';
const ORDERS = '/public/v1/guest/orders';
const QUOTE = '/public/v1/guest/orders/quote';

const CLEANING = addOption({
  id: 701, title: 'Ménage', priceType: 'per_stay', price: 30, category: 'Services', autoOptionType: 'cleaning', prices: { 1: 80, 2: 30 },
});
sell('option', CLEANING);

const cleaning = { lines: [{ kind: 'option', id: CLEANING, quantity: 1 }] };
const shopItem = async (call) => (await call('GET', SHOP)).body.data.categories.flatMap((c) => c.items).find((i) => i.id === CLEANING);

async function withOrdering(reservationId, fn, options = {}) {
  const ctx = await openOrdering(reservationId, options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

test('rule 115: a stay without the cleaning buys it at its lodging\'s price, once', async () => {
  const stay = seedStay({ propertyId: 1 });
  await withOrdering(stay, async ({ call }) => {
    const before = await shopItem(call);
    assert.equal(before.price, 80, 'the lodging\'s own price');
    assert.equal(before.unavailableReason, undefined);
    const ordered = await call('POST', ORDERS, { ...cleaning, payment: 'note' });
    assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
    assert.equal((await shopItem(call)).unavailableReason, 'Déjà prévu pour votre séjour', 'never a second cleaning');
    const again = await call('POST', QUOTE, cleaning);
    assert.equal(again.body.data.lines[0].unavailable, true);
    assert.equal(again.body.data.lines[0].unavailableReason, 'Déjà prévu pour votre séjour');
  });
});

test('rule 115: the cleaning already on the fiche is not sold again, the order is refused', async () => {
  const stay = seedStay({ propertyId: 2 });
  db.prepare(`INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice)
    VALUES (?, ?, 1, 30, 1, 'per_stay', 30)`).run(stay, CLEANING);
  await withOrdering(stay, async ({ call }) => {
    const item = await shopItem(call);
    assert.equal(item.unavailableReason, 'Déjà prévu pour votre séjour');
    assert.equal(item.price, 30, 'the other lodging\'s own price');
    const refused = await call('POST', ORDERS, { ...cleaning, payment: 'note' });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stay, CLEANING).n, 1);
  }, { propertyId: 2 });
});
