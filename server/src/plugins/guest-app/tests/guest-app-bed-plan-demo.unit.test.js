// specs/guest-app/guest-app-party-and-beds.md rule 31 — a demo session shows the « Couchages » card and page like a real stay's (the demo's two adults on the lodging's plan) and
// writes nothing: no assignment, no counters, no history, no push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const { startApi } = require('./guestAppFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');
const { PLAN } = require('./bedPlanFixtures');

const { db, livePlugins, fakeProvider } = fx;
const API = '/public/v1/guest';
const WRITES = ['reservations', 'reservation_options', 'reservation_history', 'guest_bed_assignments'];
const counts = () => Object.fromEntries(WRITES.map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]));

test('the demo answers the card and the page, simulates the validation and writes nothing', async () => {
  const pushes = [];
  const ctx = await startApi(db, {
    commit: require('../../../domains/reservations/utils/extraSale'),
    push: () => ({ sendToPref: async (key, payload) => { pushes.push({ key, payload }); return { sent: 1 }; } }),
    guestHost: 'sejour.example.test',
  });
  const teardown = livePlugins(ctx.api, { card: fakeProvider() });
  try {
    createLodgingsModel(db).save(9701, { enabled: true, bedPlan: PLAN });
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token });
    const switched = await ctx.call('POST', `${API}/sessions/demo/switch`, { propertyId: 9701, moment: 'preArrival' });
    assert.equal(switched.body.data.bedsCard.state, 'todo');
    const before = counts();
    const page = (await ctx.call('GET', `${API}/beds`)).body.data;
    assert.equal(page.travellers, 2);
    assert.equal(page.frozen, false);
    const refused = await ctx.call('PUT', `${API}/beds`, { beds: { m1: 1 }, cots: {}, message: '' });
    assert.equal(refused.body.error.code, 'BEDS_INVALID');
    const done = await ctx.call('PUT', `${API}/beds`, { beds: { m1: 2 }, cots: {}, message: 'Bonjour' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body.data.counters, { singleBeds: 0, doubleBeds: 1 });
    assert.equal(done.body.data.demo, true);
    assert.deepEqual(counts(), before);
    assert.equal(pushes.length, 0);
    assert.equal((await ctx.call('GET', `${API}/beds`)).body.data.assignment, null);
  } finally { await ctx.close(); teardown(); }
});
