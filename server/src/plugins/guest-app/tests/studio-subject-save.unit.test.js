// specs/guest-app/guest-app-studio-subject-interface.md rules 10, 11 and 27 — saving a screen: the whole draft is judged, every refusal names its field by path (a row of `rows` included),
// all or nothing is written, and the lodging’s side effects (the code, the neutral pages) still happen. A `bar` screen saves; an `immediate` one refuses a bar save.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio, sell, addOption } = require('./studioFixtures');
const createLodgingsModel = require('../models/lodgingsModel');
const createBathSpacesModel = require('../models/bathSpacesModel');

const run = (body, options) => async () => {
  const studio = await startStudio(options);
  try { await body(studio); } finally { await studio.close(); }
};

// An exception is a date the operator enters: inside the window around today (stayDates.entryDateMessage).
const XMAS = `${new Date().getFullYear() + 1}-12-25`;

const stored = (db, type, id) => JSON.parse(db.prepare('SELECT valuesJson FROM guest_app_subject_values WHERE type = ? AND instanceId = ?').get(type, String(id)).valuesJson);

test('rule 10: a saved screen answers the fresh screen and the instance’s state; the values land in the generic store, the password encrypted', run(async ({ put, db }) => {
  const res = await put('lodging', 1, 'infos', {
    enabled: true, heroMediaId: null, 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': 'sapin42', 'wifi.note': '', contacts: [{ name: 'Adrien', phone: '0600000000' }],
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.instance, { enabled: true, stateLabel: null });
  assert.equal(res.body.screen.key, 'infos');
  const values = stored(db, 'lodging', 1);
  assert.equal(values.enabled, true);
  assert.deepEqual(values.contacts, [{ name: 'Adrien', phone: '0600000000' }], 'an empty optional field is not stored');
  assert.match(values.wifi.passwordEncrypted, /^enc:v1:/);
  assert.equal(JSON.stringify(values).includes('sapin42'), false);
  assert.equal(createLodgingsModel(db).get(1).wifi.password, 'sapin42', 'the model decrypts it for the guests');
}));

test('rule 10: the first time a lodging enters the app it gets its code and the neutral pages, as with the former route', run(async ({ put, db }) => {
  await put('lodging', 1, 'infos', { enabled: true });
  assert.ok(db.prepare('SELECT lodgingCode FROM guest_app_lodgings WHERE propertyId = 1').get().lodgingCode);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM guest_booklet_placements WHERE propertyId = 1').get().n > 0);
  await put('lodging', 1, 'infos', { enabled: false });
  assert.ok(db.prepare('SELECT lodgingCode FROM guest_app_lodgings WHERE propertyId = 1').get().lodgingCode, 'the code survives a switch off');
  assert.equal(createLodgingsModel(db).get(1).enabled, false);
}));

test('rule 11: a refusal is 422 { message, errors } and the errors are keyed by the path of the field, down into the rows', run(async ({ put, db, screen, fieldOf }) => {
  await put('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': '', 'wifi.note': '' });
  const res = await put('lodging', 1, 'infos', {
    'wifi.available': true, 'wifi.network': '', 'wifi.password': 'x'.repeat(129), contacts: [{ name: 'Ok' }, { name: '  ', phone: '1' }, { name: 'N'.repeat(81) }],
  });
  assert.equal(res.status, 422);
  assert.deepEqual(Object.keys(res.body.errors).sort(), ['contacts.1.name', 'contacts.2.name', 'wifi.network', 'wifi.password']);
  assert.equal(res.body.errors['wifi.network'], 'Le nom du réseau est obligatoire quand le wifi est disponible.');
  assert.equal(res.body.errors['wifi.password'], 'Mot de passe : 128 caractères au plus.');
  assert.equal(res.body.errors['contacts.2.name'], 'Nom : 80 caractères au plus.');
  assert.equal(res.body.message, Object.values(res.body.errors)[0]);
  // all or nothing: the valid network sent beside the refused ones was not written, and the first save stands
  const { body } = await screen('lodging', 1, 'infos');
  assert.equal(fieldOf(body, 'wifi.network').value, 'Granja');
  assert.equal(stored(db, 'lodging', 1).contacts.length, 0);
}));

test('rule 11: a field hidden by `visibleWhen` is neither judged nor written — no wifi, no network required', run(async ({ put, db }) => {
  await put('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': 'a', 'wifi.note': '' });
  const res = await put('lodging', 1, 'infos', { 'wifi.available': false, 'wifi.network': '' });
  assert.equal(res.status, 200);
  assert.deepEqual([stored(db, 'lodging', 1).wifi.available, stored(db, 'lodging', 1).wifi.network], [false, 'Granja']);
}));

test('rule 11: a bath’s refused address is marked on its own field with the server’s sentence; the contacts a bath could not enter are saved', run(async ({ put, db }) => {
  const refused = await put('bath', 5, 'infos', { giftUrl: 'http://cadeaux.example.test', bookUrl: 'https://reserver.example.test' });
  assert.deepEqual([refused.status, refused.body.errors], [422, { giftUrl: 'L’adresse doit commencer par https://.' }]);
  assert.equal(refused.body.message, 'L’adresse doit commencer par https://.');
  const saved = await put('bath', 5, 'infos', {
    enabled: true, giftUrl: 'https://cadeaux.example.test', bookUrl: '', contacts: [{ name: 'Accueil', phone: '0475000000' }],
  });
  assert.equal(saved.status, 200);
  const space = createBathSpacesModel(db).get(5);
  assert.deepEqual([space.enabled, space.giftUrl, space.bookUrl, space.contacts], [true, 'https://cadeaux.example.test', '', [{ name: 'Accueil', phone: '0475000000' }]]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_booklet_placements WHERE propertyId = -5').get().n, 0, 'a bath is seeded no pages, as before');
}));

test('rules 7, 11: the module list is a permutation of the offered keys with the locked ones on', run(async ({ put, screen, fieldOf }) => {
  const list = fieldOf((await screen('bath', 5, 'modules')).body, 'modules').value.map(({ key, on }) => ({ key, on }));
  const reordered = [list[0], list[2], list[1], ...list.slice(3)].map((m) => (m.key === 'contacts' ? { ...m, on: true } : m));
  const ok = await put('bath', 5, 'modules', { modules: reordered });
  assert.equal(ok.status, 200);
  assert.deepEqual(fieldOf(ok.body.screen, 'modules').value.map((m) => [m.key, m.on]), reordered.map((m) => [m.key, m.on]));
  const session = (await put('bath', 5, 'modules', { modules: reordered.map((m) => (m.key === 'session' ? { ...m, on: false } : m)) }));
  assert.deepEqual([session.status, session.body.errors.modules], [422, '« Ma séance » est toujours affiché.']);
  assert.equal((await put('bath', 5, 'modules', { modules: reordered.slice(1) })).body.errors.modules, 'La liste des modules est incomplète.');
  assert.equal((await put('bath', 5, 'modules', { modules: [...reordered.slice(1), { key: 'wifi', on: true }] })).body.errors.modules, 'Module inconnu ou en double.');
  assert.equal((await put('lodging', 1, 'modules', { modules: [{ key: 'gate', on: 'yes' }] })).status, 422);
}));

test('rule 10: an `immediate` screen refuses a bar save, a `none` one too', run(async ({ put }) => {
  assert.deepEqual([(await put('lodging', 1, 'livret', {})).status, (await put('lodging', 1, 'livret', {})).body.code], [400, 'NOT_SAVABLE']);
  assert.equal((await put('establishment', 'main', 'photos', {})).status, 400);
  assert.equal((await put('lodging', 1, 'infos', null)).status, 422);
}));

test('rule 11: the establishment’s save writes the plugin settings; GuestFlow’s own address and a missing pickup place are refused', run(async ({ put, settings }) => {
  const ok = await put('establishment', 'main', 'application', { appName: ' Mon domaine ', soliomapEmbed: true, maxOrderTotal: 800, soliomapUrl: 'https://map.example.test' });
  assert.equal(ok.status, 200);
  assert.deepEqual([settings.get('appName'), settings.get('soliomapEmbed'), settings.get('maxOrderTotal'), settings.get('soliomapUrl')], ['Mon domaine', '1', '800', 'https://map.example.test']);
  const own = await put('establishment', 'main', 'application', { guestHost: 'Gestion.example.test' });
  assert.deepEqual([own.status, Object.keys(own.body.errors)], [422, ['guestHost']]);
  assert.match(own.body.errors.guestHost, /adresse de GuestFlow/);
  const hostname = await put('establishment', 'main', 'application', { guestHost: 'not a host' });
  assert.equal(hostname.status, 422);
  assert.equal((await put('establishment', 'main', 'application', { maxOrderTotal: 0 })).body.errors.maxOrderTotal, 'Montant maximal d’une commande : entre 1 et 10000 €.');
  assert.equal((await put('establishment', 'main', 'application', { soliomapUrl: 'http://x.example.test' })).body.errors.soliomapUrl, 'L’adresse doit commencer par https://.');
  const pickup = await put('establishment', 'main', 'service', { fulfilment: 'pickup', pickupPlace: '  ' });
  assert.deepEqual([pickup.status, Object.keys(pickup.body.errors)], [422, ['pickupPlace']]);
  assert.equal(settings.get('fulfilment'), 'delivery', 'nothing was written');
  const delivery = await put('establishment', 'main', 'service', { fulfilment: 'delivery', pickupPlace: '' });
  assert.equal(delivery.status, 200);
  assert.equal((await put('establishment', 'main', 'service', { fulfilment: 'pickup', pickupPlace: 'À l’accueil' })).status, 200);
  assert.equal(settings.get('pickupPlace'), 'À l’accueil');
}));

test('rule 7: the service hours save one scope — the shared ones, or a lodging made its own — and a week or an exception refused is named', run(async ({ put, screen, fieldOf, op, db }) => {
  const week = (ranges) => Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, ranges]));
  const ok = await put('establishment', 'main', 'service', { hoursScope: 'shared', weekly: week([{ from: '08:00', to: '20:00' }]), exceptions: [{ date: XMAS, closed: true }] });
  assert.equal(ok.status, 200);
  assert.deepEqual(fieldOf(ok.body.screen, 'weekly').value['1'], [{ from: '08:00', to: '20:00' }]);
  assert.deepEqual(fieldOf(ok.body.screen, 'exceptions').value, [{ date: XMAS, closed: true }]);
  const bad = await put('establishment', 'main', 'service', { weekly: week([{ from: '20:00', to: '08:00' }]), exceptions: [{ date: XMAS }] });
  assert.deepEqual(Object.keys(bad.body.errors).sort(), ['exceptions', 'weekly']);
  // a lodging follows the shared hours until it is made its own
  const own = await op('establishment', 'main', 'weekly', 'read', { scope: '1' });
  assert.deepEqual([own.status, own.body.followsShared, own.body.weekly['1']], [200, true, [{ from: '08:00', to: '20:00' }]]);
  const untouched = await put('establishment', 'main', 'service', { hoursScope: '1', hoursOwn: false, weekly: own.body.weekly, exceptions: own.body.exceptions });
  assert.equal(untouched.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_app_service_hours WHERE propertyId = 1').get().n, 0, 'saving what it follows does not make it its own');
  await put('establishment', 'main', 'service', { hoursScope: '1', hoursOwn: true, weekly: week([{ from: '09:00', to: '12:00' }]), exceptions: [] });
  const mine = await op('establishment', 'main', 'weekly', 'read', { scope: '1' });
  assert.deepEqual([mine.body.followsShared, mine.body.weekly['2']], [false, [{ from: '09:00', to: '12:00' }]]);
  const back = await op('establishment', 'main', 'weekly', 'backToShared', { scope: '1' });
  assert.deepEqual([back.status, back.body.followsShared, back.body.message], [200, true, 'Ce logement suit de nouveau les horaires communs.']);
  assert.equal((await op('establishment', 'main', 'weekly', 'backToShared', { scope: 'shared' })).status, 400);
  assert.equal((await op('establishment', 'main', 'weekly', 'read', { scope: '99' })).status, 404);
  assert.equal(fieldOf((await screen('establishment', 'main', 'service')).body, 'weekly').value['1'][0].from, '08:00');
}));

test('rule 7: the Boutique saves the sell switch and the presentation, all articles or none, a refusal naming the article', run(async ({ put, db, screen, fieldOf }) => {
  addOption(db, { id: 10, title: 'Bière locale', price: 6, category: 'Boissons' });
  addOption(db, { id: 11, title: 'Planche apéro', price: 14, category: 'Plats' });
  const items = fieldOf((await screen('lodging', 1, 'boutique')).body, 'items').value;
  const options = items.filter((i) => i.kind === 'option');
  assert.deepEqual(options.map((i) => [i.id, i.title, i.sold, i.subtitle.startsWith(`${i.category} · `)]), [[10, 'Bière locale', false, true], [11, 'Planche apéro', false, true]]);
  const draft = options.map((i) => ({ kind: i.kind, id: i.id, sold: i.sold, shortDescriptionFr: i.shortDescriptionFr || '', maxQuantity: i.maxQuantity }));
  const refused = await put('lodging', 1, 'boutique', { items: [{ ...draft[0], sold: true }, { ...draft[1], shortDescriptionFr: 'x'.repeat(141) }] });
  assert.deepEqual([refused.status, Object.keys(refused.body.errors)], [422, ['items.1']]);
  assert.match(refused.body.errors['items.1'], /^Planche apéro : /);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_app_items WHERE sold = 1').get().n, 0, 'the valid article was not sold either');
  const ok = await put('lodging', 1, 'boutique', { items: [{ ...draft[0], sold: true, shortDescriptionFr: 'Brassée ici' }, draft[1]] });
  assert.equal(ok.status, 200);
  const sold = fieldOf(ok.body.screen, 'items').value.find((i) => i.id === 10);
  assert.deepEqual([sold.sold, sold.shortDescriptionFr], [true, 'Brassée ici']);
  assert.equal((await put('lodging', 1, 'boutique', { items: [{ kind: 'option', id: 999, sold: true }] })).body.errors['items.0'], 'Article introuvable');
}));

test('rule 7: the Domotique save is judged by the blocks’ own validator, every refusal at its `blocks.<n>…` path', run(async ({ put, screen, fieldOf }) => {
  const blocks = fieldOf((await screen('lodging', 1, 'domotique')).body, 'blocks').value;
  assert.equal(blocks.length, 6);
  const refused = await put('lodging', 1, 'domotique', { blocks: blocks.map((b, i) => (i === 0 ? { ...b, on: true } : b)) });
  assert.deepEqual([refused.status, Object.keys(refused.body.errors)], [422, ['blocks.0.equipmentId']]);
  const ok = await put('lodging', 1, 'domotique', { blocks: blocks.map((b) => (b.kind === 'rain' ? { ...b, on: false } : b)) });
  assert.equal(ok.status, 200);
}));

test('rule 27: the former routes and the new store agree — a write through one is read by the other', run(async ({ call, put, screen, fieldOf }) => {
  await call('PUT', '/api/guest-app/lodgings/1', { enabled: true, wifi: { available: true, network: 'Ancien', password: 'p' }, contacts: [{ name: 'Via l’ancienne route' }] });
  const infos = (await screen('lodging', 1, 'infos')).body;
  assert.deepEqual([fieldOf(infos, 'enabled').value, fieldOf(infos, 'wifi.network').value, fieldOf(infos, 'contacts').value], [true, 'Ancien', [{ name: 'Via l’ancienne route' }]]);
  await put('lodging', 1, 'infos', { 'wifi.network': 'Nouveau' });
  const kept = (await call('GET', '/api/guest-app/lodgings/1')).body.wifi;
  assert.deepEqual([kept.network, kept.available], ['Nouveau', true], 'a draft that names one wifi field leaves the switch as it was');
  await call('PUT', '/api/guest-app/bath-spaces/5', { enabled: true, contacts: [{ name: 'Bain' }], giftUrl: 'https://c.example.test' });
  const bath = (await screen('bath', 5, 'infos')).body;
  assert.deepEqual([fieldOf(bath, 'giftUrl').value, fieldOf(bath, 'contacts').value], ['https://c.example.test', [{ name: 'Bain' }]]);
}));

test('rule 11: a save that does not name a required field still needs it once the draft shows it — the pickup place, the wifi network (as the former routes refused)', run(async ({ put, settings, db }) => {
  const pickup = await put('establishment', 'main', 'service', { fulfilment: 'pickup' });
  assert.deepEqual([pickup.status, Object.keys(pickup.body.errors)], [422, ['pickupPlace']]);
  assert.equal(settings.get('fulfilment'), 'delivery', 'nothing was written');
  const wifi = await put('lodging', 1, 'infos', { 'wifi.available': true });
  assert.deepEqual([wifi.status, wifi.body.errors['wifi.network']], [422, 'Le nom du réseau est obligatoire quand le wifi est disponible.']);
  await put('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja' });
  assert.equal((await put('lodging', 1, 'infos', { 'wifi.note': 'Box dans l’entrée' })).status, 200, 'a stored network satisfies the rule');
  assert.equal(createLodgingsModel(db).get(1).wifi.network, 'Granja');
}));

test('rule 25: until the former columns are dropped, a save mirrors them — the previous release would read the same lodging and the same bath', run(async ({ put, db }) => {
  await put('lodging', 1, 'infos', { enabled: true, 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': 'sapin42', contacts: [{ name: 'Adrien' }] });
  const lodging = db.prepare('SELECT enabled, wifiAvailable, wifiNetwork, wifiPasswordEncrypted, contactsJson FROM guest_app_lodgings WHERE propertyId = 1').get();
  assert.deepEqual([lodging.enabled, lodging.wifiAvailable, lodging.wifiNetwork, JSON.parse(lodging.contactsJson)], [1, 1, 'Granja', [{ name: 'Adrien' }]]);
  assert.match(lodging.wifiPasswordEncrypted, /^enc:v1:/, 'never in clear');
  assert.equal((await put('bath', 5, 'infos', { enabled: true, bookUrl: 'https://example.test/bain' })).status, 200);
  const bath = db.prepare('SELECT enabled, bookUrl FROM guest_app_bath_spaces WHERE resourceId = 5').get();
  assert.deepEqual([bath.enabled, bath.bookUrl], [1, 'https://example.test/bain']);
}));
