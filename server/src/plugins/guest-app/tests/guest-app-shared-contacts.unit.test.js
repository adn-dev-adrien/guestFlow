// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 3-6 — the contacts every place shows are the core settings' list: the lodging's and the bath's payloads,
// the tile and its prerequisite, the saves that no longer write them, the routes that refuse them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const {
  startStudio, addStay, setEstate,
} = require('./studioFixtures');
const { openStay } = require('./guestAppFixtures');
const { startBath } = require('./bathSessionFixtures');
const createLodgingsModel = require('../models/lodgingsModel');
const createBathSpacesModel = require('../models/bathSpacesModel');
const { MODULES, PREREQUISITES } = require('../modules');
const bathModules = require('../bathModules');

const GUEST = '/public/v1/guest';
const LIST = [{ name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01' }, { name: 'Adrien', email: 'adrien@example.test', whatsapp: '+33600000002' }];
const withContactsOn = (modules) => modules.map(({ key, on }) => ({ key, on: key === 'contacts' ? true : on }));

const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

test('rule 3: two lodgings and a bath read the same list — the models, in the operator’s order, an empty field left out, the links built (rule 19)', run(async ({ db }) => {
  setEstate(db, { contacts: [{ name: 'Sophie', role: 'Accueil', phone: '06', whatsapp: '', email: '' }, { name: 'Adrien', role: '', phone: '', whatsapp: '+33', email: 'a@b.test' }] });
  const expected = [
    { name: 'Sophie', role: 'Accueil', phone: '06', telUrl: 'tel:06' },
    {
      name: 'Adrien', whatsapp: '+33', whatsappUrl: 'https://wa.me/33', email: 'a@b.test', mailto: 'mailto:a@b.test',
    },
  ];
  const lodgings = createLodgingsModel(db);
  assert.deepEqual(lodgings.get(1).contacts, expected);
  assert.deepEqual(lodgings.get(2).contacts, expected);
  assert.deepEqual(lodgings.listAll().map((l) => l.contacts), [expected, expected]);
  assert.deepEqual(createBathSpacesModel(db).get(5).contacts, expected);
}));

test('rule 3: a lodging session’s /lodging carries the list when its module is on; /me has the tile', run(async ({ db, call, put, screen, fieldOf }) => {
  setEstate(db, { contacts: LIST });
  addStay(db);
  await put('lodging', 1, 'infos', { enabled: true });
  const modules = withContactsOn(fieldOf((await screen('lodging', 1, 'modules')).body, 'modules').value);
  await put('lodging', 1, 'modules', { modules });
  assert.equal((await openStay(call, db, 1)).status, 200);
  assert.deepEqual((await call('GET', `${GUEST}/lodging`)).body.data.contacts, [
    {
      name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01', telUrl: 'tel:0600000001',
    },
    {
      name: 'Adrien', whatsapp: '+33600000002', whatsappUrl: 'https://wa.me/33600000002', email: 'adrien@example.test', mailto: 'mailto:adrien@example.test',
    },
  ]);
  assert.ok((await call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'));
}));

test('rules 3, 4: an empty list means no tile and no contacts, whatever the switch says', run(async ({ db, call, put, screen, fieldOf }) => {
  addStay(db);
  await put('lodging', 1, 'infos', { enabled: true });
  await put('lodging', 1, 'modules', { modules: withContactsOn(fieldOf((await screen('lodging', 1, 'modules')).body, 'modules').value) });
  assert.equal((await openStay(call, db, 1)).status, 200);
  assert.ok(!(await call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'));
  assert.deepEqual((await call('GET', `${GUEST}/lodging`)).body.data.contacts, []);
  setEstate(db, { contacts: LIST });
  assert.ok((await call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'), 'typed in Réglages: the tile appears with no Studio save');
}));

test('rule 4: the tile stays a choice of each place — its words point at Réglages, its prerequisite is « the list is not empty »', () => {
  [MODULES, bathModules.MODULES].forEach((catalogue) => {
    const entry = catalogue.find((m) => m.key === 'contacts');
    assert.equal(entry.hint, 'Les contacts de Paramètres › Établissement.');
    assert.equal(entry.unmet, 'Sans tuile tant qu’aucun contact n’est saisi dans Paramètres › Établissement.');
    assert.equal(entry.on, false, 'still off until a place turns it on');
  });
  assert.equal(PREREQUISITES.contacts({ contactCount: 0 }), false);
  assert.equal(PREREQUISITES.contacts({ contactCount: 1 }), true);
  assert.equal(bathModules.PREREQUISITES.contacts({ contactCount: 2 }), true);
});

test('rule 3: « Mon bain » reads the same list', async () => {
  const ctx = await startBath({ modules: [{ key: 'session', on: true, order: 0 }, { key: 'contacts', on: true, order: 1 }, { key: 'gate', on: true, order: 2 }, { key: 'shop', on: true, order: 3 }, { key: 'booklet', on: true, order: 4 }, { key: 'orders', on: true, order: 5 }] });
  try {
    assert.equal((await ctx.open()).status, 200);
    assert.deepEqual((await ctx.call('GET', `${GUEST}/lodging`)).body.data.contacts, []);
    setEstate(ctx.db, { contacts: LIST });
    assert.deepEqual((await ctx.call('GET', `${GUEST}/lodging`)).body.data.contacts.map((c) => c.name), ['Sophie', 'Adrien']);
    assert.ok((await ctx.call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'));
  } finally { await ctx.close(); }
});

test('rule 5: the booklet’s contact block with the source `lodging` shows the shared list', run(async ({ db, call, put, op }) => {
  setEstate(db, { contacts: [{ name: 'Sophie', phone: '06 00 00 00 01' }] });
  addStay(db);
  await put('lodging', 1, 'infos', { enabled: true });
  const page = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'urgences', title: { fr: 'Urgences' } });
  await op('lodging', 1, 'booklet', 'blockCreate', { pageId: page.body.page.id, type: 'contact', data: { source: 'lodging' } });
  await op('lodging', 1, 'booklet', 'publish');
  assert.equal((await openStay(call, db, 1)).status, 200);
  const block = (await call('GET', `${GUEST}/booklet/pages/urgences`)).body.data.blocks[0];
  assert.deepEqual(block.contacts.map((c) => c.name), ['Sophie']);
}));

test('rules 5, 6: a save of a lodging or a bath writes no contact — the list and the old columns stay as they are', run(async ({ db, put }) => {
  setEstate(db, { contacts: LIST });
  db.prepare("INSERT INTO guest_app_lodgings (propertyId, contactsJson) VALUES (1, '[{\"name\":\"Ancien\"}]')").run();
  await put('lodging', 1, 'infos', { enabled: true, 'wifi.available': false });
  await put('bath', 5, 'infos', { enabled: true });
  assert.equal(JSON.parse(db.prepare('SELECT guestContactsJson AS j FROM app_settings WHERE id = 1').get().j).length, 2);
  assert.equal(db.prepare('SELECT contactsJson AS j FROM guest_app_lodgings WHERE propertyId = 1').get().j, '[{"name":"Ancien"}]', 'the old column is kept, unread');
  assert.equal(JSON.parse(db.prepare("SELECT valuesJson AS j FROM guest_app_subject_values WHERE type = 'lodging' AND instanceId = '1'").get().j).contacts, undefined);
}));

test('rule 6: no route writes contacts any more — « Champ inconnu. » on the former routes, a field refused on the Studio’s', run(async ({ call, put }) => {
  const lodging = await call('PUT', '/api/guest-app/lodgings/1', { enabled: true, contacts: [{ name: 'x' }] });
  assert.deepEqual([lodging.status, lodging.body.error], [400, 'Champ inconnu.']);
  const bath = await call('PUT', '/api/guest-app/bath-spaces/5', { contacts: [{ name: 'x' }] });
  assert.deepEqual([bath.status, bath.body.error], [400, 'Champ inconnu.']);
  const studio = await put('lodging', 1, 'infos', { enabled: true, contacts: [{ name: 'x' }] });
  assert.deepEqual([studio.status, studio.body.errors], [422, { contacts: 'Champ inconnu.' }]);
}));

test('rule 5: the Studio draws one line per contact, « — » when there is none', run(async ({ db, screen, fieldOf }) => {
  assert.equal(fieldOf((await screen('lodging', 1, 'infos')).body, 'contacts').value, '—');
  setEstate(db, { contacts: [{ name: 'Sophie', role: 'Accueil', phone: '06' }, { name: 'Adrien' }] });
  assert.deepEqual(fieldOf((await screen('lodging', 1, 'infos')).body, 'contacts').value, ['Sophie · Accueil · 06', 'Adrien']);
  assert.deepEqual(fieldOf((await screen('bath', 5, 'infos')).body, 'contacts').value, ['Sophie · Accueil · 06', 'Adrien']);
}));

// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 22 — the « appelez-nous » sheets (arrival hour, bath move) are not the « Urgences & contacts » tile: a stay session's /lodging carries
// the shared list whatever the tile's switch; the tile stays a choice of each place.
test('rule 22: the contacts module off (its default), a stay session still reads the list; the tile stays absent', run(async ({ db, call, put }) => {
  setEstate(db, { contacts: [{ name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01' }] });
  addStay(db);
  await put('lodging', 1, 'infos', { enabled: true });
  assert.equal((await openStay(call, db, 1)).status, 200);
  assert.ok(!(await call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'), 'no tile while the switch is off');
  assert.deepEqual((await call('GET', `${GUEST}/lodging`)).body.data.contacts.map((c) => c.name), ['Sophie']);
  assert.ok(!(await call('GET', `${GUEST}/lodging`)).body.data.modules.some((m) => m.key === 'contacts'));
}));
