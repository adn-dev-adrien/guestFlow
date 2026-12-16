// specs/linen/bathrobe-stay-option.md rules 6-7 — the shop says the count a guest may adjust on the bath linen and on the bathrobe (default, minimum, maximum), from the server.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, addStay, enable, freshDb, latestStayToken, livePlugins, sell, startApi,
} = require('./guestAppFixtures');

test('the shop carries `count` on the bathrobe and the bath linen only', async () => {
  const teardown = livePlugins({});
  const db = freshDb();
  const { api, call, close } = await startApi(db);
  try {
    db.prepare('UPDATE properties SET maxGuests = 6 WHERE id = 1').run();
    addStay(db, { adults: 2, teens: 1, children: 2 });
    addOption(db, { id: 1, title: 'Peignoir', priceType: 'per_stay', price: 5, autoOptionType: 'bathrobe' });
    db.prepare('UPDATE options SET countsAsBathrobe = 1 WHERE id = 1').run();
    addOption(db, { id: 2, title: 'Linge de toilette', priceType: 'per_person', price: 8, autoOptionType: 'bathroom_linen' });
    addOption(db, { id: 3, title: 'Cidre', priceType: 'per_stay', price: 4 });
    addOption(db, { id: 4, title: 'Linge forfait', priceType: 'per_stay', price: 20, autoOptionType: 'bathroom_linen' });
    [1, 2, 3, 4].forEach((id) => sell(db, 'option', id));
    enable(api, db, 1, {});
    const cookie = (await call('POST', '/public/v1/guest/sessions', { stayToken: latestStayToken(db, 1) })).setCookie.split(';')[0];
    const shop = (await call('GET', '/public/v1/guest/shop', null, { cookie })).body.data;
    const items = shop.categories.flatMap((c) => c.items);
    const countOf = (id) => items.find((i) => i.id === id).count;
    assert.deepEqual(countOf(1), { kind: 'bathrobes', default: 3, min: 1, max: 6 });
    assert.deepEqual(countOf(2), { kind: 'persons', default: 5, min: 1, max: 6 });
    assert.equal(countOf(3), undefined);
    assert.equal(countOf(4), undefined, 'a bath linen priced per stay carries no count (specs/linen/bathrobe-stay-option.md §10, LOW a)');
  } finally {
    await close();
    teardown();
  }
});
