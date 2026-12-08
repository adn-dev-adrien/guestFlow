// specs/guest-app/guest-app-studio-subject-interface.md rule 27 — every reader of a lodging’s or a bath’s values reads through `subjectValuesModel`: what the Studio saves is what the guests read
// (`/lodging`, `/me`, the booklet, « Mon bain »’s home and end screen, the demo), and the old columns, no longer read, cannot make a payload stale.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio, STUDIO } = require('./studioFixtures');
const { addStay, latestStayToken } = require('./guestAppFixtures');
const { startBath, RESOURCE_ID } = require('./bathSessionFixtures');
const { optionalPlugin } = require('../../sdk/testing');
const { createBathSubject } = optionalPlugin(() => require('../../hourly-resources/studioSubject'));
const { createLodgingSubject } = require('../../../studio/lodgingSubject');
const createLodgingsModel = require('../models/lodgingsModel');
const createBathSpacesModel = require('../models/bathSpacesModel');

const GUEST = '/public/v1/guest';
const NO_COOKIE = { cookie: null };
const codeOf = (db, id = 1) => db.prepare('SELECT lodgingCode FROM guest_app_lodgings WHERE propertyId = ?').get(id).lodgingCode;

test('rule 27: what the Studio saves for a lodging is what `/lodging`, `/me` and the booklet’s wifi block read — and nothing in the old columns is', async () => {
  const studio = await startStudio();
  try {
    const { db, call, put, op } = studio;
    addStay(db);
    await put('lodging', 1, 'infos', {
      enabled: true, 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': 'sapin42', 'wifi.note': 'Salon', contacts: [{ name: 'Adrien', role: 'Accueil', phone: '0600000000' }],
    });
    const modules = (await studio.screen('lodging', 1, 'modules')).body.sections[0].fields[0].value.map(({ key, on }) => ({ key, on: key === 'contacts' ? true : on }));
    await put('lodging', 1, 'modules', { modules });
    const page = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'wifi', title: { fr: 'Wifi' } });
    await op('lodging', 1, 'booklet', 'blockCreate', { pageId: page.body.page.id, type: 'wifi', data: {} });
    await op('lodging', 1, 'booklet', 'publish');
    const lodging = (await call('GET', `${GUEST}/lodging?lodgingCode=${codeOf(db)}`, null, NO_COOKIE)).body.data;
    assert.deepEqual([lodging.name, lodging.wifi.network, lodging.wifi.password, lodging.wifi.note], ['La Granja', 'Granja', 'sapin42', 'Salon']);
    assert.deepEqual(lodging.contacts.map((c) => c.name), ['Adrien']);
    // the old columns hold garbage: no reader looks at them
    db.prepare("UPDATE guest_app_lodgings SET enabled = 0, wifiAvailable = 0, wifiNetwork = 'STALE', contactsJson = '[]', modulesJson = '[]', heroMediaId = 99 WHERE propertyId = 1").run();
    const again = (await call('GET', `${GUEST}/lodging?lodgingCode=${codeOf(db)}`, null, NO_COOKIE)).body.data;
    assert.deepEqual([again.wifi.network, again.contacts.length], ['Granja', 1]);
    assert.equal((await call('POST', `${GUEST}/sessions`, { stayToken: latestStayToken(db) }, NO_COOKIE)).status, 200);
    const me = (await call('GET', `${GUEST}/me`)).body.data;
    assert.ok(me.tiles.some((t) => t.key === 'wifi'));
    const booklet = (await call('GET', `${GUEST}/booklet/pages/wifi`)).body.data;
    assert.equal(JSON.stringify(booklet).includes('Granja'), true, 'the booklet’s wifi block reads the saved network');
    // switch the lodging off through the Studio: its code answers like an unknown one, the stay link too
    await put('lodging', 1, 'infos', { enabled: false });
    assert.equal((await call('GET', `${GUEST}/lodging?lodgingCode=${codeOf(db)}`, null, NO_COOKIE)).status, 401);
    assert.equal((await call('POST', `${GUEST}/sessions`, { stayToken: latestStayToken(db) }, NO_COOKIE)).body.error.code, 'CODE_NOT_FOUND');
  } finally { await studio.close(); }
});

test('rule 27: the lodging model answers from the values — list, enabled, by code, code of — and a lodging written by the former route is read the same way', async () => {
  const studio = await startStudio();
  try {
    const { db, call } = studio;
    await call('PUT', '/api/guest-app/lodgings/2', { enabled: true, heroMediaId: null, contacts: [{ name: 'Via l’ancienne route' }] });
    const model = createLodgingsModel(db);
    assert.deepEqual(model.listAll().map((l) => [l.propertyId, l.enabled, l.hasLodgingCode]), [[2, true, true], [1, false, false]]);
    assert.deepEqual(model.listEnabled().map((l) => l.name), ['L\'Estiva']);
    const code = model.codeOf(2);
    assert.equal(model.findEnabledByCode(code).propertyId, 2);
    assert.equal(model.findEnabled(1), null);
    assert.equal(model.codeOf(1), null);
    assert.equal(model.regenerateCode(1), null, 'a lodging out of the app has no code to regenerate');
    const fresh = model.regenerateCode(2);
    assert.notEqual(fresh, code);
    assert.equal(model.findEnabledByCode(code), null);
    assert.equal(model.findEnabledByCode(fresh).contacts[0].name, 'Via l’ancienne route');
    assert.equal(model.get(99), null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_app_subject_values').get().n, 1);
  } finally { await studio.close(); }
});

test('rule 27: a bath’s home, contacts and end-screen addresses are the values the Studio saved; the old table is not read', async () => {
  const ctx = await startBath({ api: { subjects: () => [createBathSubject({ db: () => ctx.db })] } });
  try {
    ctx.db.exec('ALTER TABLE resources ADD COLUMN sellableExternally INTEGER DEFAULT 0');
    ctx.db.prepare('UPDATE resources SET sellableExternally = 1').run();
    const saved = await ctx.call('PUT', `${STUDIO}/subjects/bath/${RESOURCE_ID}/screens/infos`, {
      values: { enabled: true, giftUrl: 'https://cadeaux.example.test', bookUrl: 'https://reserver.example.test', contacts: [{ name: 'Accueil', phone: '0475000000' }] },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    ctx.db.prepare("UPDATE guest_app_bath_spaces SET enabled = 0, giftUrl = 'https://stale.example.test', contactsJson = '[]'").run();
    const model = createBathSpacesModel(ctx.db);
    assert.deepEqual([model.get(RESOURCE_ID).giftUrl, model.get(RESOURCE_ID).contacts.length, model.listEnabled().map((s) => s.resourceId), model.findEnabled(RESOURCE_ID).bookUrl], ['https://cadeaux.example.test', 1, [RESOURCE_ID], 'https://reserver.example.test']);
    assert.equal((await ctx.open()).status, 200);
    const me = (await ctx.call('GET', `${GUEST}/me`)).body.data;
    assert.equal(me.kind, 'session');
    assert.ok(JSON.stringify(me).includes('Accueil') || me.tiles.length > 0);
    const list = await ctx.call('GET', '/api/guest-app/bath-spaces');
    assert.deepEqual([list.body.spaces[0].enabled, list.body.spaces[0].giftUrl, list.body.spaces[0].contacts[0].name], [true, 'https://cadeaux.example.test', 'Accueil']);
    // the demo lists the switched-on spaces from the same model
    assert.deepEqual(model.listEnabled().map((s) => s.name), ['Bain nordique']);
  } finally { await ctx.close(); }
});

test('rule 27: the bath’s contacts entered in the Studio make the « Mon bain » contacts tile, which no screen let anyone fill before', async () => {
  const ctx = await startBath({ api: { subjects: () => [createBathSubject({ db: () => ctx.db })] } });
  try {
    ctx.db.exec('ALTER TABLE resources ADD COLUMN sellableExternally INTEGER DEFAULT 0');
    ctx.db.prepare('UPDATE resources SET sellableExternally = 1').run();
    const modules = (await ctx.call('GET', `${STUDIO}/subjects/bath/${RESOURCE_ID}/screens/modules`)).body.sections[0].fields[0].value.map(({ key, on }) => ({ key, on: key === 'contacts' ? true : on }));
    await ctx.call('PUT', `${STUDIO}/subjects/bath/${RESOURCE_ID}/screens/modules`, { values: { modules } });
    await ctx.open();
    assert.ok(!(await ctx.call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'), 'on, but nobody to call');
    await ctx.call('PUT', `${STUDIO}/subjects/bath/${RESOURCE_ID}/screens/infos`, { values: { contacts: [{ name: 'Accueil', phone: '0475000000' }] } });
    assert.ok((await ctx.call('GET', `${GUEST}/me`)).body.data.tiles.some((t) => t.key === 'contacts'));
  } finally { await ctx.close(); }
});

test('rule 27: the demo shows the lodgings and baths the Studio switched on, nothing else', async () => {
  const studio = await startStudio();
  try {
    const lodgings = createLodgingsModel(studio.db);
    assert.deepEqual(lodgings.listEnabled(), []);
    await studio.put('lodging', 2, 'infos', { enabled: true });
    await studio.put('bath', 5, 'infos', { enabled: true });
    assert.deepEqual(lodgings.listEnabled().map((l) => l.propertyId), [2]);
    assert.deepEqual(createBathSpacesModel(studio.db).listEnabled().map((s) => s.resourceId), [5]);
    assert.equal(createLodgingSubject({ db: () => studio.db }).instances().length, 2);
  } finally { await studio.close(); }
});
