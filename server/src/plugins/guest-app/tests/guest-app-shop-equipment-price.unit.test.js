// specs/linen/bathrobe-stay-option.md rule 2 (§10, M3) — the bath screen of the guest app reads the equipment's price for the stay's property:
// the shop asks the offer for a hosted guest AND names the stay's property. The article is offered only where the lodging sells it (loop dec3 guest-shop-1).
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addResource, addStay, enable, freshDb, latestStayToken, livePlugins, sell, startApi,
} = require('./guestAppFixtures');
const registry = require('../../sdk/registry');

test('the bath\'s equipment unit label is asked for the stay\'s property', async () => {
  const teardown = livePlugins({});
  const db = freshDb();
  const { api, call, close } = await startApi(db);
  const asked = [];
  registry.ensure('hourly-resources').resourceBookingOffer = {
    equipmentFor: (args) => {
      asked.push(args);
      return { ok: true, units: 1, label: 'Peignoir', line: { unitCents: args.propertyId === 2 ? 500 : 800 } };
    },
    limits: () => ({ ok: true, maxPeople: 6 }),
  };
  try {
    addStay(db, { propertyId: 2, reservationNumber: 'R-99-002' });
    addResource(db, { id: 6, name: 'Bain nordique' });
    db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (1, 'Peignoir', 'per_stay', 8)").run();
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (2, 1)').run();
    db.prepare("UPDATE resources SET equipmentArticleRef = 'option:1' WHERE id = 6").run();
    sell(db, 'resource', 6);
    enable(api, db, 2, {});
    const cookie = (await call('POST', '/public/v1/guest/sessions', { stayToken: latestStayToken(db, 2) })).setCookie.split(';')[0];
    const shop = (await call('GET', '/public/v1/guest/shop', null, { cookie })).body.data;
    const bath = shop.categories.flatMap((c) => c.items).find((i) => i.id === 6);
    assert.equal(asked[0].propertyId, 2);
    assert.equal(asked[0].customer, 'hosted');
    assert.match(bath.equipment.unitLabel, /^5\s?€/);
  } finally {
    await close();
    teardown();
  }
});
