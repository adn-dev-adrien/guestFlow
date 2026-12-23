// specs/guest-app/guest-app-arrival-time.md rule 31 — a demo session plays the card and the sheet like a real one and writes nothing: no hour, no order, no link, no push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const { startApi } = require('./guestAppFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');

const { db, fakeProvider, livePlugins } = fx;
const API = '/public/v1/guest';
const WRITES = ['reservations', 'clients', 'reservation_options', 'reservation_resources', 'reservation_custom_options', 'reservation_nights', 'reservation_history',
  'guest_orders', 'guest_arrival_times', 'guest_bath_shifts', 'payment_links', 'terms_acceptances'];
const counts = () => Object.fromEntries(WRITES.map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]));

async function openDemo() {
  const pushes = [];
  const ctx = await startApi(db, {
    commit: require('../../../domains/reservations/utils/extraSale'),
    push: () => ({ sendToPref: async (key, payload) => { pushes.push({ key, payload }); return { sent: 1 }; } }),
    guestHost: 'sejour.example.test',
  });
  const teardown = livePlugins(ctx.api, { card: fakeProvider() });
  createLodgingsModel(db).save(9701, { enabled: true });
  const link = createDemoLinkModel(db).ensure(ctx.clock.now);
  await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token });
  const switched = await ctx.call('POST', `${API}/sessions/demo/switch`, { propertyId: 9701, moment: 'preArrival' });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  return { ...ctx, pushes, close: async () => { await ctx.close(); teardown(); } };
}

test('the demo card, the hours, the quote and the save are answered like a real stay’s and nothing is written', async () => {
  const ctx = await openDemo();
  try {
    const before = counts();
    const me = await ctx.call('GET', `${API}/me`);
    assert.equal(me.body.data.arrivalTime.state, 'say');
    const list = await ctx.call('GET', `${API}/arrival-time`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const early = list.body.data.arrival.times.find((t) => t.state === 'early');
    assert.ok(early && early.surcharge > 0, JSON.stringify(list.body.data.arrival.times.slice(0, 3)));
    const quote = await ctx.call('POST', `${API}/arrival-time/quote`, { time: early.time });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.ok(quote.body.data.total > 0 && quote.body.data.canCard);
    const note = await ctx.call('POST', `${API}/arrival-time`, { time: early.time, payment: 'note', acceptedTotal: quote.body.data.total });
    assert.deepEqual([note.status, note.body.data.demo], [200, true], JSON.stringify(note.body));
    const card = await ctx.call('POST', `${API}/arrival-time`, { time: early.time, payment: 'card', acceptedTotal: quote.body.data.total });
    assert.deepEqual([card.status, card.body.data.demo, card.body.data.status], [200, true, 'confirmed']);
    const refused = await ctx.call('POST', `${API}/arrival-time`, { time: early.time, payment: 'none' });
    assert.equal(refused.status, 400);
    assert.deepEqual(counts(), before, 'a demo save writes nothing');
    await fx.flush();
    assert.deepEqual(ctx.pushes, [], 'and pushes nobody');
    const again = await ctx.call('GET', `${API}/me`);
    assert.equal(again.body.data.arrivalTime.state, 'said');
  } finally { await ctx.close(); }
});

// specs/guest-app/guest-app-arrival-time.md rule 45
test('M9 — a demo free change or note sells nothing and leaves no simulated order; only a card payment does, and the hour stays answered', async () => {
  const ctx = await openDemo();
  try {
    const orders = async () => (await ctx.call('GET', `${API}/orders`)).body.data.orders.length;
    assert.equal(await orders(), 0);
    const list = await ctx.call('GET', `${API}/arrival-time`);
    const early = list.body.data.arrival.times.find((t) => t.state === 'early');
    const free = await ctx.call('POST', `${API}/arrival-time`, { time: list.body.data.arrival.current, payment: 'none', acceptedTotal: 0 });
    assert.equal(free.status, 200, JSON.stringify(free.body));
    const quote = await ctx.call('POST', `${API}/arrival-time/quote`, { time: early.time });
    const note = await ctx.call('POST', `${API}/arrival-time`, { time: early.time, payment: 'note', acceptedTotal: quote.body.data.total });
    assert.equal(note.status, 200, JSON.stringify(note.body));
    assert.equal(await orders(), 0, 'no order for a free change or a note');
    assert.equal((await ctx.call('GET', `${API}/arrival-time`)).body.data.answered, true);
    const card = await ctx.call('POST', `${API}/arrival-time`, { time: early.time, payment: 'card', acceptedTotal: quote.body.data.total });
    assert.equal(card.status, 200, JSON.stringify(card.body));
    assert.equal(await orders(), 1, 'the card payment leaves its simulated order');
  } finally { await ctx.close(); }
});
