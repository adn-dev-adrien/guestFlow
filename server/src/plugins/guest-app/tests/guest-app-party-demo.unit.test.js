// specs/guest-app/guest-app-party-and-beds.md rules 1-10 — a demo session shows the « Voyageurs » page, quotes and « adds » like a real stay and writes nothing: no counts, no order,
// no history, no push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const { startApi } = require('./guestAppFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');

const { db, livePlugins, fakeProvider } = fx;
const API = '/public/v1/guest';
const WRITES = ['reservations', 'reservation_history', 'guest_orders'];
const counts = () => Object.fromEntries(WRITES.map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]));

test('the demo answers the page and the quote, simulates the addition and writes nothing', async () => {
  const pushes = [];
  const ctx = await startApi(db, {
    commit: require('../../../domains/reservations/utils/extraSale'),
    push: () => ({ sendToPref: async (key, payload) => { pushes.push({ key, payload }); return { sent: 1 }; } }),
    guestHost: 'sejour.example.test',
  });
  const teardown = livePlugins(ctx.api, { card: fakeProvider() });
  try {
    db.prepare('UPDATE properties SET maxGuests = 5, maxBabies = 1 WHERE id = 9701').run();
    createLodgingsModel(db).save(9701, { enabled: true });
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token });
    const switched = await ctx.call('POST', `${API}/sessions/demo/switch`, { propertyId: 9701, moment: 'preArrival' });
    assert.equal(switched.body.data.stay.partyLabel, '2 voyageurs');
    const before = counts();
    const page = (await ctx.call('GET', `${API}/party`)).body.data;
    assert.deepEqual([page.partyLabel, page.left], ['2 voyageurs', { guests: 3, babies: 1 }]);
    const over = await ctx.call('POST', `${API}/party/quote`, { add: { adults: 4 } });
    assert.equal(over.body.error.code, 'PARTY_OVER_CAPACITY');
    const quote = (await ctx.call('POST', `${API}/party/quote`, { add: { adults: 1 } })).body.data;
    assert.deepEqual([quote.totalCents, quote.buttons.none], [0, 'Ajouter 1 voyageur']);
    const done = await ctx.call('POST', `${API}/party`, { add: { adults: 1 }, quotedTotalCents: 0 });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data.demo, true);
    assert.match(done.body.data.notice, /^1 voyageur ajouté, sans supplément\./);
    assert.deepEqual(counts(), before);
    assert.equal(pushes.length, 0);
    assert.equal((await ctx.call('GET', `${API}/party`)).body.data.partyLabel, '2 voyageurs');
  } finally { await ctx.close(); teardown(); }
});
