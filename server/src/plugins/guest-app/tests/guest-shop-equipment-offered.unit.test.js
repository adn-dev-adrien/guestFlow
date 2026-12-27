// specs/resources/per-person-equipment.md rule 36 (reads rule 21; loop dec3 guest-shop-1) — the shop offers a bath's equipment only where the stay's lodging sells the article; an order
// that carries a count of an article the lodging does not sell is refused, never silently left unbilled.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestOrderFixtures');
const registry = require('../../sdk/registry');

const {
  addBath, addOption, db, hasHourly, isoPlus, openOrdering, seedStay, sell,
} = fx;

const ROBE = addOption({ id: 3860, title: 'Peignoir', priceType: 'per_stay', price: 5 });
const BATH = addBath({ id: 3861 });
sell('resource', BATH);
db.prepare('UPDATE resources SET equipmentArticleRef = ? WHERE id = ?').run(`option:${ROBE}`, BATH);
// L'Estiva (property 2) does not sell the article.
db.prepare('DELETE FROM property_options WHERE propertyId = 2 AND optionId = ?').run(ROBE);

const DAY = isoPlus(6);
const lines = (equipment) => [{ kind: 'resource', id: BATH, sessions: [{ date: DAY, start: '10:00', end: '11:00', equipment }] }];

async function open(propertyId) {
  const ctx = await openOrdering(seedStay({ propertyId, start: 5, end: 9, checkedIn: 0 }), { propertyId });
  registry.ensure('hourly-resources').resourceBookingOffer = {
    equipmentFor: () => ({ ok: true, units: 1, label: 'Peignoir', line: { unitCents: 1500 } }),
    limits: () => ({ ok: true, maxPeople: 6 }),
  };
  return ctx;
}

test('a lodging that does not sell the article gets no equipment field; one that does gets it', { skip: !hasHourly }, async () => {
  for (const [propertyId, offered] of [[2, false], [1, true]]) {
    const ctx = await open(propertyId);
    try {
      const shop = (await ctx.call('GET', '/public/v1/guest/shop')).body.data;
      const bath = shop.categories.flatMap((c) => c.items).find((i) => i.id === BATH);
      assert.equal(Boolean(bath.equipment), offered, `property ${propertyId}`);
    } finally { await ctx.close(); }
  }
});

test('an order with equipment 2 on a lodging that does not sell the article is refused; at 0 it passes; where it is sold it is billed', { skip: !hasHourly }, async () => {
  const ctx = await open(2);
  try {
    const refused = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: lines(2) });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    const none = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: lines(0) });
    assert.equal(none.status, 200, JSON.stringify(none.body));
  } finally { await ctx.close(); }
  const sells = await open(1);
  try {
    const base = (await sells.call('POST', '/public/v1/guest/orders/quote', { lines: lines(0) })).body.data.total;
    const two = await sells.call('POST', '/public/v1/guest/orders/quote', { lines: lines(2) });
    assert.equal(two.status, 200, JSON.stringify(two.body));
    assert.equal(two.body.data.total, base + 10, 'two robes at the lodging\'s 5 €');
  } finally { await sells.close(); }
});
