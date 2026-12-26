// specs/guest-app/guest-app.md rule 115 — the end-of-stay cleaning is sold once: a stay that already carries it reads
// is not listed in the shop and its order is refused « Déjà prévu pour votre séjour »; another stay buys it at its lodging's price,
// and specs/sas/sas-cleaning-platform-price.md — an Airbnb stay at its platform's cleaning fee (122 €).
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
// A retired « Ménage » listed first (production has one): the shop's price never depends on which cleaning article a query meets first.
// date-literal-ok: an archive stamp, never compared with today
db.prepare("INSERT INTO options (id, title, price, priceType, autoOptionType, archivedAt) VALUES (700, 'Ménage', 80, 'per_stay', 'cleaning', '2026-06-15')").run();
db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('Airbnb', 15.5) ON CONFLICT(name) DO UPDATE SET commissionPercent = 15.5").run();
db.prepare("UPDATE properties SET platformCleaningFees = ? WHERE id = 1")
  .run(JSON.stringify([{ platform: 'Airbnb', cleaningNet: 80, choresNet: 22.92, net: 102.92 }]));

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

test('rule 115, sas-cleaning-platform-price rule 6: once sold in the app (Studio switch), a stay without the cleaning buys it at its lodging\'s price, once', async () => {
  const stay = seedStay({ propertyId: 1 });
  await withOrdering(stay, async ({ call }) => {
    const before = await shopItem(call);
    assert.equal(before.price, 80, 'the lodging\'s own price');
    assert.equal(before.unavailableReason, undefined);
    const ordered = await call('POST', ORDERS, { ...cleaning, payment: 'note' });
    assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
    assert.equal(await shopItem(call), undefined, 'hidden once the stay has it');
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
    assert.equal(await shopItem(call), undefined, 'hidden: the fiche already carries it');
    const refused = await call('POST', ORDERS, { ...cleaning, payment: 'note' });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(stay, CLEANING).n, 1);
  }, { propertyId: 2 });
});

test('rule 115, sas-cleaning-platform-price rule 8: one order cannot buy two cleanings — the shop bounds it at 1, an order of 2 is refused', async () => {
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

test('sas-cleaning-platform-price rules 1, 3: an Airbnb stay sees, is quoted and buys the cleaning at 122 euros; a Booking stay at 80', async () => {
  const airbnb = seedStay({ propertyId: 1, platform: 'Airbnb' });
  await withOrdering(airbnb, async ({ call }) => {
    assert.equal((await shopItem(call)).price, 122);
    const quote = await call('POST', QUOTE, cleaning);
    assert.equal(quote.body.data.lines[0].unavailable, undefined, JSON.stringify(quote.body));
    assert.equal(quote.body.data.total, 122, JSON.stringify(quote.body));
    assert.equal((await call('POST', ORDERS, { ...cleaning, payment: 'note' })).status, 200);
    assert.equal(db.prepare('SELECT totalPrice FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(airbnb, CLEANING).totalPrice, 122);
  });
  await withOrdering(seedStay({ propertyId: 1, platform: 'Booking.com' }), async ({ call }) => {
    assert.equal((await shopItem(call)).price, 80);
  });
});

test('sas-cleaning-platform-price rule 7: a custom « Frais de ménage » line hides the cleaning and its order is refused', async () => {
  const stay = seedStay({ propertyId: 1, platform: 'Airbnb' });
  db.prepare("INSERT INTO reservation_custom_options (reservationId, description, amount) VALUES (?, 'Frais de ménage (Airbnb)', 102.92)").run(stay);
  await withOrdering(stay, async ({ call }) => {
    assert.equal(await shopItem(call), undefined);
    const refused = await call('POST', ORDERS, { ...cleaning, payment: 'note' });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
  });
});

test('sas-cleaning-platform-price rule 7: a lodging that offers the cleaning by default does not sell it again', async () => {
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (2, ?, 1)').run(CLEANING);
  try {
    await withOrdering(seedStay({ propertyId: 2 }), async ({ call }) => {
      assert.equal(await shopItem(call), undefined);
    }, { propertyId: 2 });
  } finally {
    db.prepare('DELETE FROM property_option_defaults WHERE propertyId = 2 AND optionId = ?').run(CLEANING);
  }
});
