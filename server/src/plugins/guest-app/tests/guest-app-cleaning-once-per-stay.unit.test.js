// specs/guest-app/guest-app.md rule 115 — the end-of-stay cleaning is sold once: a stay that already carries it reads
// « Déjà prévu pour votre séjour » in the shop and its order is refused; another stay buys it at its lodging's price.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, fakeProvider, openOrdering, seedStay, sell,
} = require('./guestOrderFixtures');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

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

test('rule 115: one order cannot buy two cleanings — the shop bounds it at 1, an order of 2 is refused', async () => {
  const stay = seedStay({ propertyId: 1 });
  await withOrdering(stay, async ({ call }) => {
    assert.equal((await shopItem(call)).maxQuantity, 1);
    const two = await call('POST', ORDERS, { lines: [{ kind: 'option', id: CLEANING, quantity: 2 }], payment: 'note' });
    assert.notEqual(two.status, 200, JSON.stringify(two.body));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stay, CLEANING).n, 0);
  });
});

test('rule 115: a card cleaning paid after the stay got one meanwhile is a conflict — never a second cleaning', async () => {
  const stay = seedStay({ propertyId: 1 });
  const card = fakeProvider();
  await withOrdering(stay, async ({ call }) => {
    const pending = await call('POST', ORDERS, { ...cleaning, payment: 'card' });
    assert.equal(pending.status, 200, JSON.stringify(pending.body));
    const { orderId } = pending.body.data;
    // An unpaid card order holds nothing (rule 108): the note order is accepted meanwhile.
    assert.equal((await call('POST', ORDERS, { ...cleaning, payment: 'note' })).status, 200);
    const link = db.prepare('SELECT pl.* FROM payment_links pl JOIN guest_orders o ON o.paymentLinkId = pl.id WHERE o.id = ?').get(orderId);
    card.pay(link.providerLinkId);
    await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
    });
    assert.equal(db.prepare('SELECT status FROM guest_orders WHERE id = ?').get(orderId).status, 'paid_conflict');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stay, CLEANING).n, 1, 'one cleaning on the fiche');
  }, { card, guestHost: 'sejour.example.test' });
});
