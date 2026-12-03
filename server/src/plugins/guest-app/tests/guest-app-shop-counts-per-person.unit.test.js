// specs/linen/bathrobe-stay-option.md §10 (LOW a) — the shop carries `count` on a bath linen only when it is priced per person (the people served), and on the bathrobe.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, addStay, enable, freshDb, latestStayToken, livePlugins, sell, startApi,
} = require('./guestAppFixtures');

test('a bath linen priced per stay carries no count', async () => {
  const teardown = livePlugins({});
  const db = freshDb();
  const { api, call, close } = await startApi(db);
  try {
    addStay(db, { adults: 2, teens: 1, children: 2 });
    addOption(db, { id: 2, title: 'Linge de toilette', priceType: 'per_person', price: 8, autoOptionType: 'bathroom_linen' });
    addOption(db, { id: 3, title: 'Linge forfait', priceType: 'per_stay', price: 20, autoOptionType: 'bathroom_linen' });
    [2, 3].forEach((id) => sell(db, 'option', id));
    enable(api, db, 1, {});
    const cookie = (await call('POST', '/public/v1/guest/sessions', { stayToken: latestStayToken(db, 1) })).setCookie.split(';')[0];
    const items = (await call('GET', '/public/v1/guest/shop', null, { cookie })).body.data.categories.flatMap((c) => c.items);
    assert.equal(items.find((i) => i.id === 2).count.kind, 'persons');
    assert.equal(items.find((i) => i.id === 3).count, undefined);
  } finally {
    await close();
    teardown();
  }
});
