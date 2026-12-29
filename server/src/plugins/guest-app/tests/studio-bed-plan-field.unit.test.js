// specs/guest-app/guest-app-party-and-beds.md rules 11-12 and studio-subject-interface rule 7 — the « Couchages » screen of a lodging and its `bedPlan` field: the closed catalogue of bed
// types, stable ids made by the server and kept across saves, every refusal at the path of its field, the plan stored in the lodging's values and read back by the guest side.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio } = require('./studioFixtures');
const createLodgingsModel = require('../models/lodgingsModel');
const types = require('../studio/fieldTypes');

const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

const DRAFT = {
  floors: [{ name: '1er étage', rooms: [{ name: 'Chambre Verte', cots: 2, beds: [{ type: 'double' }, { type: 'bunk' }] }] }, { name: 'Grenier', rooms: [{ name: 'Dortoir', cots: 0, beds: [{ type: 'single' }, { type: 'extra' }] }] }],
};

test('the catalogue knows `bedPlan`; the screen carries its types, limits and words', run(async ({ screen, fieldOf }) => {
  assert.ok(types.TYPES.includes('bedPlan'));
  const { body, status } = await screen('lodging', 1, 'couchages');
  assert.equal(status, 200);
  assert.deepEqual([body.title, body.save, body.preview], ['Couchages', 'bar', 'bedPlan']);
  const field = fieldOf(body, 'bedPlan');
  assert.equal(field.type, 'bedPlan');
  assert.equal(field.value, null);
  assert.deepEqual(field.props.types.map((t) => [t.value, t.places]), [['double', 2], ['single', 1], ['bunk', 2], ['bunk3', 3], ['extra', 1]]);
  assert.equal(field.props.limits.cots, 3);
}));

test('a save stores the plan with server-made ids, a second save keeps the ids it is given, and the guest side reads it', run(async ({ put, screen, fieldOf, db }) => {
  const saved = await put('lodging', 1, 'couchages', { bedPlan: DRAFT });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const plan = fieldOf(saved.body.screen, 'bedPlan').value;
  const ids = [plan.floors[0].id, plan.floors[0].rooms[0].id, ...plan.floors[0].rooms[0].beds.map((b) => b.id)];
  assert.ok(ids.every((id) => /^[a-z0-9]{10}$/.test(id)) && new Set(ids).size === 4, ids.join());
  assert.deepEqual(plan.floors[1].rooms[0].beds.map((b) => [b.type, b.extra]), [['single', false], ['extra', true]]);
  const renamed = JSON.parse(JSON.stringify(plan));
  renamed.floors[0].rooms[0].name = 'Chambre Bleue';
  await put('lodging', 1, 'couchages', { bedPlan: renamed });
  const back = fieldOf((await screen('lodging', 1, 'couchages')).body, 'bedPlan').value;
  assert.equal(back.floors[0].rooms[0].id, plan.floors[0].rooms[0].id);
  assert.equal(back.floors[0].rooms[0].name, 'Chambre Bleue');
  assert.deepEqual(createLodgingsModel(db).bedPlanOf(1), back);
  const emptied = await put('lodging', 1, 'couchages', { bedPlan: null });
  assert.equal(emptied.status, 200);
  assert.equal(createLodgingsModel(db).bedPlanOf(1), null);
}));

test('saving the plan keeps the lodging\'s other values, and saving another screen keeps the plan', run(async ({ put, db }) => {
  await put('lodging', 1, 'infos', { enabled: true });
  await put('lodging', 1, 'couchages', { bedPlan: DRAFT });
  await put('lodging', 1, 'infos', { 'wifi.available': false });
  const lodgings = createLodgingsModel(db);
  assert.equal(lodgings.get(1).enabled, true);
  assert.equal(lodgings.bedPlanOf(1).floors.length, 2);
}));

test('every refusal is the server\'s sentence at the path of its field, and nothing is written', run(async ({ put, db }) => {
  const bad = { floors: [{ name: '', rooms: [{ name: 'A', cots: 4, beds: [{ type: 'hammock' }] }] }, { name: 'Grenier', rooms: [] }] };
  const res = await put('lodging', 1, 'couchages', { bedPlan: bad });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  const errors = res.body.errors || (res.body.error && res.body.error.errors) || {};
  assert.deepEqual(Object.keys(errors).sort(), ['bedPlan.floors.0.name', 'bedPlan.floors.0.rooms.0.beds.0.type', 'bedPlan.floors.0.rooms.0.cots']);
  assert.equal(createLodgingsModel(db).bedPlanOf(1), null);
  const tooMany = { floors: [{ name: 'RDC', rooms: [{ name: 'A', beds: Array.from({ length: 11 }, () => ({ type: 'single' })) }] }] };
  assert.equal((await put('lodging', 1, 'couchages', { bedPlan: tooMany })).status, 422);
}));
