// specs/guest-app/guest-app-party-and-beds.md rules 39 and 43 — the « Couchages » preview model on the draft's plan, and the Studio drafting every type the server can save.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio } = require('./studioFixtures');
const types = require('../studio/fieldTypes');

const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

const plan = (beds, cots = 1) => ({ floors: [{ name: '', rooms: [{ name: 'Dortoir', cots, beds }] }] });

test('the model is the guest page on the draft: everyone and every cot to place, the same ids at each redraw', run(async ({ preview }) => {
  const draft = { bedPlan: plan([{ type: 'double' }, { type: 'bunk3' }, { type: 'extra' }]) };
  const first = await preview('lodging', 1, 'couchages', draft);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const { model } = first.body;
  assert.deepEqual([model.kind, model.activeTab, model.caption], ['bedPlan', 'home', 'Tous les couchages du plan, lits d’appoint compris. Rien n’est enregistré ici.']);
  const { data } = model;
  assert.deepEqual([data.travellers, data.babies, data.babyBeds, data.cotsToPlace, data.frozen, data.assignment], [6, 1, 1, 1, false, null]);
  assert.deepEqual(data.floors[0].rooms[0].beds.map((b) => [b.id, b.places]), [['f0-r0-b0', 2], ['f0-r0-b1', 3], ['f0-r0-b2', 1]]);
  assert.deepEqual(data.suggestion, { beds: { 'f0-r0-b0': 2, 'f0-r0-b1': 3, 'f0-r0-b2': 1 }, cots: { 'f0-r0': 1 } });
  assert.deepEqual((await preview('lodging', 1, 'couchages', draft)).body.model.data, data);
}));

test('a plan without a bed has no page, and a refused draft is refused', run(async ({ preview }) => {
  for (const bedPlan of [null, plan([])]) {
    // eslint-disable-next-line no-await-in-loop
    const { body } = await preview('lodging', 1, 'couchages', { bedPlan });
    assert.deepEqual([body.model.data, body.model.emptyLabel], [null, 'Sans couchage déclaré, le voyageur ne voit pas cette page.']);
  }
  assert.equal((await preview('lodging', 1, 'couchages', { bedPlan: plan([{ type: 'hammock' }]) })).status, 422);
}));

test('the Studio drafts exactly the types the server saves', async () => {
  const { isDraftable } = await import('../apps/studio/src/utils/screenValues.js');
  types.TYPES.forEach((type) => assert.equal(isDraftable({ type }), Boolean(types.get(type).saveable), type));
});
