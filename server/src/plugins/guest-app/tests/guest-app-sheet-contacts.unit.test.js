// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 22 — the « appelez-nous » sheets (arrival hour, bath move) are not the
// « Urgences & contacts » tile: a stay session's /lodging carries the shared list whatever the tile's switch; the tile stays a choice of each place.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio, addStay, setEstate } = require('./studioFixtures');
const { openStay } = require('./guestAppFixtures');

const GUEST = '/public/v1/guest';
const LIST = [{ name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01' }];

const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

test('rule 22: the contacts module off (its default), a stay session still reads the list; the tile stays absent', run(async ({ db, call, put }) => {
  setEstate(db, { contacts: LIST });
  addStay(db);
  await put('lodging', 1, 'infos', { enabled: true });
  assert.equal((await openStay(call, db, 1)).status, 200);
  assert.ok(!(await call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'), 'no tile while the switch is off');
  assert.deepEqual((await call('GET', `${GUEST}/lodging`)).body.data.contacts.map((c) => c.name), ['Sophie']);
  assert.ok(!(await call('GET', `${GUEST}/lodging`)).body.data.modules.some((m) => m.key === 'contacts'));
}));

test('rule 22: no contact listed in Réglages, the list stays empty', run(async ({ db, call, put }) => {
  addStay(db);
  await put('lodging', 1, 'infos', { enabled: true });
  assert.equal((await openStay(call, db, 1)).status, 200);
  assert.deepEqual((await call('GET', `${GUEST}/lodging`)).body.data.contacts, []);
}));
