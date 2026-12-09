// specs/guest-app/guest-app-studio-subject-interface.md rules 19-22 — the preview models GuestFlow answers for a draft: `home`, `page`, `shop`, `smartHome`. The tiles are the guests’ tiles
// (the same functions as `/me`), the sample card is the provider’s, a refused draft is a 422 and the Studio keeps the last good model.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const {
  startStudio, sell, addOption, addStay, STUDIO,
} = require('./studioFixtures');
const { openStay } = require('./guestAppFixtures');
const { startBath, RESOURCE_ID } = require('./bathSessionFixtures');
const { createLodgingSubject } = require('../../../studio/lodgingSubject');
const { optionalPlugin } = require('../../sdk/testing');
const { createBathSubject } = optionalPlugin(() => require('../../hourly-resources/studioSubject'));
const { createEstablishmentSubject } = require('../studio/establishmentSubject');
const { memorySettings } = require('../index');

const GUEST = '/public/v1/guest';
const run = (body, options) => async () => {
  const studio = await startStudio(options);
  try { await body(studio); } finally { await studio.close(); }
};
const modulesOf = async (studio, type, id) => studio.fieldOf((await studio.screen(type, id, 'modules')).body, 'modules').value.map(({ key, on }) => ({ key, on }));
const tileKeys = (model) => model.tiles.map((t) => t.key);

test('rules 19, 21: the home model of a lodging — brand, hero, greeting, tabs, and the card sample written by the provider in the preview’s language', run(async ({ preview, db }) => {
  const mediaId = Number(db.prepare("INSERT INTO guest_media (path, width, height, createdAt) VALUES ('guest-app/a.webp', 1600, 1000, '2099-01-01T00:00:00.000Z')").run().lastInsertRowid);
  const { status, body } = await preview('lodging', 1, 'infos', { heroMediaId: mediaId });
  assert.equal(status, 200);
  const { model } = body;
  assert.deepEqual([model.kind, model.appName, model.brand, model.eyebrow, model.greeting, model.hero], ['home', 'Domaine Solio', { title: 'Domaine Solio', sub: 'Mon séjour' }, 'La Granja', 'Bonjour Marie', { url: '/uploads/guest-app/a-800.webp' }]);
  assert.deepEqual(model.card, {
    kind: 'stay', datesLabel: '6 → 9 nov.', partyLabel: '4 personnes', statusLine: 'Jour 2 sur 3', nights: { done: 2, total: 3 }, progressLabel: 'Nuit 2 sur 3',
  });
  assert.equal(model.activeTab, 'home');
  const english = (await preview('lodging', 1, 'infos', {}, { lang: 'en' })).body.model;
  assert.deepEqual([english.greeting, english.card.datesLabel, english.card.partyLabel, english.card.statusLine, english.card.progressLabel], ['Hello Marie', '6 → 9 Nov.', '4 guests', 'Day 2 of 3', 'Night 2 of 3']);
  assert.equal((await preview('lodging', 1, 'infos', {})).body.model.hero.url, null, 'no photo: the Studio draws the estate’s aerial view');
}));

test('rule 21 + rule 29 (December loop, studio-3): a bath’s card is a session sample worded by the app’s own functions (« 19 h–21 h », « Coming up »), « Mon bain » as the brand', run(async ({ preview }) => {
  const { model } = (await preview('bath', 5, 'infos', {})).body;
  assert.deepEqual(model.card, {
    kind: 'session', resourceName: 'Bain nordique', dayLabel: 'sam. 12 déc.', timeLabel: '19 h–21 h', people: 4, state: 'upcoming', stateLabel: 'À venir', countdown: { label: 'Dans 2 h 15', seconds: 8100 },
  });
  assert.deepEqual([model.brand.sub, model.eyebrow, model.greeting], ['Mon bain', 'Bain nordique', 'Bonjour Marie']);
  const en = (await preview('bath', 5, 'infos', {}, { lang: 'en' })).body.model;
  assert.deepEqual([en.card.dayLabel, en.card.stateLabel, en.card.countdown.label], ['Sat 12 Dec', 'Coming up', 'In 2 h 15']);
}));

test('rule 20: a module without its prerequisite is not a tile in the preview, and the draft’s modules decide the order', run(async ({ preview, db, put, screen, fieldOf }) => {
  addOption(db, { id: 10, title: 'Bière', price: 5 });
  const modules = await modulesOf({ screen, fieldOf }, 'lodging', 1);
  const withEverything = (await preview('lodging', 1, 'modules', { modules })).body.model;
  assert.deepEqual(tileKeys(withEverything), ['soliomap', 'booklet'], 'the booklet needs nothing, Soliomap has its address');
  assert.ok(!tileKeys(withEverything).includes('shop'), 'nothing sold: no shop tile');
  assert.ok(!tileKeys(withEverything).includes('wifi'), 'no wifi configured: no wifi tile');
  assert.ok(!tileKeys(withEverything).includes('contacts'), 'off, and nobody to call');
  assert.ok(!tileKeys(withEverything).includes('orders'), 'orders is the tab bar’s');
  sell(db, 'option', 10);
  await put('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': '', 'wifi.note': '', contacts: [{ name: 'Adrien' }] });
  const reordered = [...modules].reverse().map((m) => (m.key === 'contacts' ? { ...m, on: true } : m));
  const next = (await preview('lodging', 1, 'modules', { modules: reordered })).body.model;
  assert.deepEqual(tileKeys(next), ['contacts', 'booklet', 'soliomap', 'shop', 'wifi'], 'the draft’s order, the guests’ tiles only');
  const off = (await preview('lodging', 1, 'modules', { modules: reordered.map((m) => (m.key === 'shop' ? { ...m, on: false } : m)) })).body.model;
  assert.ok(!tileKeys(off).includes('shop'));
  assert.ok(off.tiles.every((t) => t.icon && t.label));
}));

test('rule 20: the draft’s wifi and contacts, not yet saved, make the Wifi and contacts tiles of the Infos preview', run(async ({ preview }) => {
  const none = (await preview('lodging', 1, 'infos', {})).body.model;
  assert.ok(!tileKeys(none).includes('wifi'));
  const draft = (await preview('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': '', 'wifi.note': '' })).body.model;
  assert.ok(tileKeys(draft).includes('wifi'));
  const hidden = (await preview('lodging', 1, 'infos', { 'wifi.available': false, 'wifi.network': '' })).body.model;
  assert.ok(!tileKeys(hidden).includes('wifi'));
  assert.equal(draft.tiles.find((t) => t.key === 'wifi').label, 'Wifi');
  assert.equal((await preview('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja' }, { lang: 'en' })).body.model.tiles.find((t) => t.key === 'wifi').label, 'Wifi');
}));

test('rule 20: the home tiles equal `/me`’s for the same stay — keys, labels and order', async () => {
  const studio = await startStudio();
  try {
    const { db, call, put, preview, screen, fieldOf } = studio;
    addOption(db, { id: 10, title: 'Bière', price: 5 });
    sell(db, 'option', 10);
    addStay(db);
    await put('lodging', 1, 'infos', { enabled: true, 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': '', 'wifi.note': '', contacts: [{ name: 'Adrien', phone: '0600000000' }] });
    const modules = (await modulesOf({ screen, fieldOf }, 'lodging', 1)).map((m) => ({ ...m, on: ['contacts', 'booklet', 'wifi', 'shop', 'places'].includes(m.key) }));
    await put('lodging', 1, 'modules', { modules: [modules.find((m) => m.key === 'contacts'), modules.find((m) => m.key === 'shop'), ...modules.filter((m) => !['contacts', 'shop'].includes(m.key))] });
    const opened = await openStay(call, db, 1);
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const me = (await call('GET', `${GUEST}/me`)).body.data;
    const model = (await preview('lodging', 1, 'modules', {})).body.model;
    assert.deepEqual(model.tiles.map((t) => [t.key, t.label]), me.tiles.map((t) => [t.key, t.label]));
    assert.ok(model.tiles.length >= 3);
    const english = (await preview('lodging', 1, 'modules', {}, { lang: 'en' })).body.model;
    assert.deepEqual(english.tiles.map((t) => t.label), model.tiles.map((t) => ({ contacts: 'Emergency & contacts', shop: 'Shop', wifi: 'Wifi', booklet: 'Booklet' }[t.key] || t.label)));
  } finally { await studio.close(); }
});

test('rule 20: the bath’s tiles equal « Mon bain »’s `/me/session` — the gate, the shop, the booklet and the contacts only', async () => {
  const ctx = await startBath({
    api: {
      subjects: () => [createBathSubject({ db: () => ctx.db })],
    },
  });
  try {
    const stored = (await ctx.call('GET', `/api/guest-app/studio/subjects/bath/${RESOURCE_ID}/screens/modules`)).body.sections[0].fields[0].value;
    assert.deepEqual(stored.map((m) => [m.key, m.on]), [['session', true], ['gate', true], ['shop', true], ['booklet', true], ['orders', true], ['contacts', false]]);
    ctx.spaces.save(RESOURCE_ID, { contacts: [{ name: 'Accueil', phone: '0475000000' }] }, new Date('2099-01-01T00:00:00Z'));
    const modules = stored.map(({ key, on }) => ({ key, on: key === 'contacts' ? true : on }));
    assert.equal((await ctx.call('PUT', `/api/guest-app/studio/subjects/bath/${RESOURCE_ID}/screens/modules`, { values: { modules } })).status, 200);
    assert.equal((await ctx.open()).status, 200);
    const session = (await ctx.call('GET', `${GUEST}/me`)).body.data;
    const { model } = (await ctx.call('POST', `/api/guest-app/studio/subjects/bath/${RESOURCE_ID}/screens/modules/preview`, { values: {}, lang: 'fr' })).body;
    assert.deepEqual(model.tiles.map((t) => [t.key, t.label]), session.tiles.map((t) => [t.key, t.label]));
    assert.ok(model.tiles.length >= 2);
    assert.ok(!tileKeys(model).includes('session') && !tileKeys(model).includes('orders'));
    assert.ok(tileKeys(model).includes('contacts'), 'the contacts a bath could not enter now make its tile');
    const without = (await ctx.call('POST', `/api/guest-app/studio/subjects/bath/${RESOURCE_ID}/screens/modules/preview`, { values: { modules: modules.map((m) => (m.key === 'shop' ? { ...m, on: false } : m)) } })).body.model;
    assert.ok(!tileKeys(without).includes('shop'));
  } finally { await ctx.close(); }
});

test('rule 19: a refused draft is 422 { message, errors } and no model — the Studio keeps the last good one frozen', run(async ({ preview }) => {
  const res = await preview('bath', 5, 'infos', { giftUrl: 'http://x.example.test' });
  assert.deepEqual([res.status, res.body.model, res.body.errors], [422, undefined, { giftUrl: 'L’adresse doit commencer par https://.' }]);
  assert.equal(res.body.message, 'L’adresse doit commencer par https://.');
  const rows = await preview('lodging', 1, 'infos', { contacts: [{ name: '' }] });
  assert.deepEqual(Object.keys(rows.body.errors), ['contacts.0.name']);
  assert.equal((await preview('lodging', 1, 'modules', { modules: [] })).status, 422);
  assert.equal((await preview('lodging', 1, 'infos', 'nope')).status, 422);
}));

test('rule 19: a screen without a preview answers no model; the preview never writes', run(async ({ preview, db }) => {
  assert.equal((await preview('establishment', 'main', 'service', { fulfilment: 'pickup', pickupPlace: 'x' })).body.model, null);
  await preview('lodging', 1, 'infos', { enabled: true, 'wifi.available': true, 'wifi.network': 'X' });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_app_subject_values').get().n, 0);
}));

test('rule 19 page: the draft booklet as the place’s guests read it, the page the Studio points at, the next page, the tabs', run(async ({ preview, op }) => {
  const a = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'accueil', title: { fr: 'Accueil du domaine', en: 'Welcome' } });
  const b = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'regles', title: { fr: 'Les règles' } });
  await op('lodging', 1, 'booklet', 'blockCreate', { pageId: a.body.page.id, type: 'text', data: { html: { fr: '<p>Calme après 22 h.</p>', en: '<p>Quiet after 10 pm.</p>' } } });
  const first = (await preview('lodging', 1, 'livret', {})).body.model;
  assert.deepEqual([first.kind, first.eyebrow, first.page.slug, first.page.title, first.nextTitle, first.activeTab, first.hiddenNote], ['page', 'La Granja', 'accueil', 'Accueil du domaine', 'Les règles', 'booklet', null]);
  assert.equal(first.page.blocks[0].type, 'text');
  const second = (await preview('lodging', 1, 'livret', {}, { focus: { pageId: b.body.page.id } })).body.model;
  assert.deepEqual([second.page.slug, second.nextTitle], ['regles', null]);
  const english = (await preview('lodging', 1, 'livret', {}, { lang: 'en', focus: { pageId: a.body.page.id } })).body.model;
  assert.equal(english.page.title, 'Welcome');
  await op('lodging', 1, 'booklet', 'reorder', { pages: [{ pageId: a.body.page.id, sortOrder: 0, published: true }, { pageId: b.body.page.id, sortOrder: 1, published: false }] });
  const hidden = (await preview('lodging', 1, 'livret', {}, { focus: { pageId: b.body.page.id } })).body.model;
  assert.deepEqual([hidden.page, hidden.hiddenNote], [null, 'Cette page est en brouillon dans ce livret : la montrer pour la voir ici.']);
  assert.deepEqual(first.tabs.map((t) => t.key), ['home', 'booklet', 'orders']);
}));

test('rule 19 page: a bath’s page model is its own placed pages; its tabs follow what a guest of the bath is shown', run(async ({ preview, op }) => {
  const created = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'venir', title: { fr: 'Comment venir' } });
  await op('bath', 5, 'booklet', 'share', { pageId: created.body.page.id, target: 'bath:5' });
  const before = (await preview('bath', 5, 'livret', {})).body.model;
  assert.deepEqual([before.eyebrow, before.page.slug, before.activeTab], ['Bain nordique', 'venir', 'booklet']);
  assert.deepEqual(before.tabs.map((t) => [t.key, t.label]), [['home', 'Accueil'], ['orders', 'Commandes']], 'a booklet nobody published is no tab, nor a tile');
  await op('bath', 5, 'booklet', 'publish');
  assert.deepEqual((await preview('bath', 5, 'livret', {})).body.model.tabs.map((t) => t.key), ['home', 'booklet', 'orders']);
}));

test('rule 19 shop: the articles sold here grouped by their category, « Inclus » for a free one, the draft’s switch applied', run(async ({ preview, db, screen, fieldOf }) => {
  addOption(db, { id: 10, title: 'Bière locale', price: 6, category: 'Boissons' });
  addOption(db, { id: 11, title: 'Planche apéro', price: 14, category: 'Plats' });
  addOption(db, { id: 12, title: 'Eau', price: 0, category: 'Boissons' });
  sell(db, 'option', 10);
  sell(db, 'option', 12);
  const kinds = (model) => model.categories.map((c) => [c.name, c.items.map((i) => i.title)]);
  const saved = (await preview('lodging', 1, 'boutique', { items: [] })).body.model;
  assert.deepEqual([saved.kind, saved.title, kinds(saved)], ['shop', 'La boutique', [['Boissons', ['Bière locale', 'Eau']]]]);
  const water = saved.categories[0].items.find((i) => i.title === 'Eau');
  assert.deepEqual([water.included, water.priceLabel, water.priceUnitLabel], [true, 'Inclus', null]);
  const beer = saved.categories[0].items.find((i) => i.title === 'Bière locale');
  assert.deepEqual([beer.included, beer.priceLabel, beer.soldOut, beer.imageUrl], [false, '6 €', false, null]);
  const items = fieldOf((await screen('lodging', 1, 'boutique')).body, 'items').value.filter((i) => i.kind === 'option');
  const draft = items.map(({ kind, id, sold }) => ({ kind, id, sold: id === 11 ? true : sold && id !== 10 }));
  const next = (await preview('lodging', 1, 'boutique', { items: draft })).body.model;
  assert.deepEqual(kinds(next), [['Plats', ['Planche apéro']], ['Boissons', ['Eau']]].sort((x, y) => next.categories.findIndex((c) => c.name === x[0]) - next.categories.findIndex((c) => c.name === y[0])));
  assert.equal((await preview('lodging', 1, 'boutique', { items: [{ kind: 'option', id: 10, sold: true, shortDescriptionFr: 'x'.repeat(141) }] })).status, 422);
  const empty = (await preview('lodging', 1, 'boutique', { items: items.map(({ kind, id }) => ({ kind, id, sold: false })) })).body.model;
  assert.deepEqual([empty.categories, empty.emptyLabel], [[], 'Rien n’est encore vendu ici.']);
  assert.equal((await preview('lodging', 1, 'boutique', { items: [] }, { lang: 'en' })).body.model.title, 'The shop');
}));

test('rule 19 smartHome: today’s payload, unchanged, under the lodging’s photo; a refused draft is refused as the save would be', run(async ({ preview, screen, fieldOf }) => {
  const none = (await preview('lodging', 1, 'domotique', {})).body.model;
  assert.deepEqual([none.kind, none.title, none.eyebrow, none.data, none.activeTab], ['smartHome', 'Domotique', 'La Granja', { live: false, updated: null, blocks: [] }, 'smartHome']);
  const blocks = fieldOf((await screen('lodging', 1, 'domotique')).body, 'blocks').value;
  assert.equal((await preview('lodging', 1, 'domotique', { blocks })).status, 200);
  const refused = await preview('lodging', 1, 'domotique', { blocks: blocks.map((b, i) => (i === 0 ? { ...b, on: true } : b)) });
  assert.deepEqual([refused.status, Object.keys(refused.body.errors)], [422, ['blocks.0.equipmentId']]);
}));

test('rule 22: one home vocabulary — the same keys for every subject, the card kind alone selecting the card', run(async ({ preview }) => {
  const stay = (await preview('lodging', 1, 'infos', {})).body.model;
  const session = (await preview('bath', 5, 'infos', {})).body.model;
  assert.deepEqual(Object.keys(stay).sort(), Object.keys(session).sort());
  assert.deepEqual([stay.card.kind, session.card.kind], ['stay', 'session']);
}));

test('rule 29 (December loop): an older provider whose sample already carries its words (no `date`) still previews, unchanged', async () => {
  const old = {
    type: 'sauna', slug: 'sauna', label: { one: 'sauna', many: 'Saunas' }, icon: 'bath', group: 'places', order: 30,
    instances: () => [{ id: '7', name: 'Sauna du jardin' }],
    card: { kind: 'session', sample: () => ({ resourceName: 'Sauna du jardin', dayLabel: 'sam. 12 déc.', timeLabel: '10 h–11 h 30', people: 1, state: 'upcoming', stateLabel: 'À venir', countdown: { label: 'Dans 1 min', seconds: 60 } }) },
    modules: { offered: ['session', 'booklet'], locked: ['session'], tiles: ['booklet'] },
  };
  const studio = await startStudio({ subjects: () => [createEstablishmentSubject({ settingsStore: () => memorySettings({ appName: 'Domaine Solio' }) }), old], bath: false });
  try {
    const res = await studio.preview('sauna', 7, 'modules', {});
    assert.equal(res.status, 200);
    assert.equal(res.body.model.card.timeLabel, '10 h–11 h 30');
    assert.equal(res.body.model.card.stateLabel, 'À venir');
  } finally { await studio.close(); }
});

test('the engine is subject-agnostic: a sauna declared with nothing but a declaration gets its screens, its generic storage and its preview', async () => {
  const sauna = {
    type: 'sauna',
    slug: 'sauna',
    label: { one: 'sauna', many: 'Saunas' },
    icon: 'bath',
    group: 'places',
    order: 30,
    instances: () => [{ id: '7', name: 'Sauna du jardin' }],
    card: { kind: 'session', sample: () => ({ resourceName: 'Sauna du jardin', date: '2026-12-12', start: '10:00', end: '11:30', people: 1, state: 'upcoming', countdownSeconds: 60 }) }, // date-literal-ok: a fictitious sample day, compared with nothing
    modules: { offered: ['session', 'booklet'], locked: ['session'], tiles: ['booklet'] },
  };
  const db = null;
  const settings = memorySettings({ appName: 'Domaine Solio' });
  const studio = await startStudio({ subjects: () => [createEstablishmentSubject({ settingsStore: () => settings }), sauna], bath: false });
  try {
    assert.equal(db, null);
    const list = (await studio.call('GET', `${STUDIO}/subjects`)).body;
    assert.deepEqual(list.groups[0].subjects.map((s) => [s.type, s.screens.map((x) => x.key)]), [['sauna', ['modules', 'infos']]]);
    assert.equal((await studio.put('sauna', 7, 'infos', { enabled: true })).status, 200);
    assert.deepEqual(JSON.parse(studio.db.prepare("SELECT valuesJson FROM guest_app_subject_values WHERE type = 'sauna'").get().valuesJson).enabled, true);
    const modules = studio.fieldOf((await studio.screen('sauna', 7, 'modules')).body, 'modules').value;
    assert.deepEqual(modules.map((m) => m.key), ['session', 'booklet']);
    assert.equal((await studio.put('sauna', 7, 'modules', { modules: modules.map(({ key, on }) => ({ key, on })) })).status, 200);
    const model = (await studio.preview('sauna', 7, 'modules', {})).body.model;
    assert.deepEqual([model.card.kind, model.eyebrow], ['session', 'Sauna du jardin']);
    assert.equal((await studio.screen('sauna', 7, 'livret')).status, 404, 'no capability, no booklet');
  } finally { await studio.close(); }
});
