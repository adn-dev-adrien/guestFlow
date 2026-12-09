// specs/guest-app/guest-app-studio-subject-interface.md rule 30 (December loop, studio-4) — a « Mon bain » space works only while its hourly resource is sold outside a stay, the very rule the
// Studio's instance list applies: unticking « vendu aux extérieurs » stops its links, its sessions and its place in the demo at once, and ticking it again brings back the saved values.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const createBathSpacesModel = require('../models/bathSpacesModel');
const { freshDb, addResource } = require('./guestAppFixtures');

// date-literal-ok: a stored timestamp compared with nothing
const AT = new Date('2026-12-09T10:00:00.000Z');

const setup = () => {
  const db = freshDb();
  addResource(db, { id: 5, name: 'Bain nordique', lodgings: [] });
  addResource(db, { id: 6, name: 'Sauna', lodgings: [] });
  const model = createBathSpacesModel(db);
  model.save(5, { enabled: true }, AT);
  model.save(6, { enabled: true }, AT);
  return { db, model };
};

test('rule 30: a space switched on whose resource is no longer sold outside stops working — findEnabled, listEnabled', () => {
  const { db, model } = setup();
  assert.deepEqual(model.listEnabled().map((s) => s.name), ['Bain nordique', 'Sauna']);
  assert.equal(model.findEnabled(5).name, 'Bain nordique');
  db.prepare('UPDATE resources SET sellableExternally = 0 WHERE id = 5').run();
  assert.deepEqual(model.listEnabled().map((s) => s.name), ['Sauna']);
  assert.equal(model.findEnabled(5), null);
  assert.deepEqual(model.listAll().map((s) => s.name), ['Sauna'], 'the Studio’s list and the working spaces agree');
});

test('rule 30: ticking the resource again brings the space back with its saved values', () => {
  const { db, model } = setup();
  db.prepare('UPDATE resources SET sellableExternally = 0 WHERE id = 5').run();
  db.prepare('UPDATE resources SET sellableExternally = 1 WHERE id = 5').run();
  assert.equal(model.findEnabled(5).enabled, true);
});
