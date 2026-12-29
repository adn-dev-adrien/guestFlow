// specs/guest-app/guest-app-studio-subject-interface.md rules 7 and 8 — the closed catalogue of field types: each simple type’s own validation, and each composite type’s operations routed through
// `POST …/fields/:field/ops/:op` to today’s controllers (their validation, not a copy of it), the Studio never calling a subject-specific URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const types = require('../studio/fieldTypes');
const {
  startStudio, STUDIO, sell, addOption,
} = require('./studioFixtures');

const frame = { subject: { modules: { offered: ['a', 'b'], locked: ['a'] } }, deps: {}, values: {} };
const check = (type, def, value) => types.get(type).validate({ key: 'f', label: 'Champ', ...def }, value, frame, 'f');

test('rule 7: the catalogue is exactly the spec’s table, and an unknown type has no handler', () => {
  assert.deepEqual([...types.TYPES].sort(), [
    'action', 'bedPlan', 'bilingualText', 'bookletPages', 'checkboxes', 'choice', 'dateExceptions', 'demoLink', 'estateMap', 'homeBlocks', 'media', 'mediaLibrary', 'moduleList', 'number', 'places',
    'position', 'posters', 'readOnly', 'rows', 'shopItems', 'switch', 'text', 'url', 'weeklyHours',
  ]);
  assert.equal(types.get('hologram'), null);
});

test('rule 7 switch: a boolean only', () => {
  assert.deepEqual(check('switch', {}, true), { value: true });
  assert.match(check('switch', {}, 'yes').errors.f, /oui ou non/);
});

test('rule 7 text: required, maxLength and pattern, trimmed when asked, the label naming the field', () => {
  assert.deepEqual(check('text', { constraints: { required: true } }, 'a'), { value: 'a' });
  assert.equal(check('text', { constraints: { required: true } }, '  ').errors.f, 'Champ : à renseigner.');
  assert.equal(check('text', { constraints: { required: true, requiredMessage: 'Un contact est invalide.' } }, '  ').errors.f, 'Un contact est invalide.');
  assert.equal(check('text', { constraints: { maxLength: 3 } }, 'abcd').errors.f, 'Champ : 3 caractères au plus.');
  assert.equal(check('text', { constraints: { pattern: '^[0-9]+$', patternMessage: 'Des chiffres.' } }, 'a1').errors.f, 'Des chiffres.');
  assert.deepEqual(check('text', { trim: true }, '  a '), { value: 'a' });
  assert.deepEqual(check('text', {}, null), { value: '' });
  assert.match(check('text', {}, 4).errors.f, /texte/);
});

test('rule 7 bilingualText: French required, each side bounded', () => {
  assert.deepEqual(check('bilingualText', { constraints: { required: true, maxLength: 5 } }, { fr: 'Salut', en: '' }), { value: { fr: 'Salut', en: '' } });
  assert.deepEqual(Object.keys(check('bilingualText', { constraints: { required: true } }, { fr: '', en: 'x' }).errors), ['f.fr']);
  assert.deepEqual(Object.keys(check('bilingualText', { constraints: { maxLength: 2 } }, { fr: 'abc', en: 'abc' }).errors), ['f.fr', 'f.en']);
});

test('rule 7 url: https:// only, 300 characters at most, empty allowed unless required', () => {
  assert.deepEqual(check('url', {}, 'https://a.example.test/x'), { value: 'https://a.example.test/x' });
  assert.deepEqual(check('url', {}, ''), { value: '' });
  assert.equal(check('url', {}, 'http://a.example.test').errors.f, 'L’adresse doit commencer par https://.');
  assert.equal(check('url', {}, `https://a.test/${'x'.repeat(300)}`).errors.f, 'L’adresse doit commencer par https://.');
  assert.equal(check('url', { constraints: { required: true } }, '').errors.f, 'Champ : à renseigner.');
});

test('rule 7 number: min, max, step and unit', () => {
  const c = { constraints: { min: 1, max: 10, step: 1, unit: '€' } };
  assert.deepEqual(check('number', c, '5'), { value: 5 });
  assert.equal(check('number', c, 0).errors.f, 'Champ : entre 1 et 10 €.');
  assert.equal(check('number', c, 2.5).errors.f, 'Champ : un nombre entier est attendu.');
  assert.match(check('number', c, 'abc').errors.f, /nombre/);
  assert.deepEqual(check('number', {}, ''), { value: null });
});

test('rule 7 choice and checkboxes: values among the options', () => {
  const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
  assert.deepEqual(check('choice', { options }, 'a'), { value: 'a' });
  assert.ok(check('choice', { options }, 'c').errors);
  assert.deepEqual(check('checkboxes', { options }, ['a', 'b']), { value: ['a', 'b'] });
  assert.ok(check('checkboxes', { options }, ['a', 'c']).errors);
  assert.ok(check('checkboxes', { options }, ['a', 'a']).errors);
  assert.deepEqual(check('choice', { options: () => options }, 'b'), { value: 'b' }, 'options may depend on the environment');
});

test('rule 7 readOnly and action: never written', () => {
  assert.equal(check('readOnly', {}, 'x').skip, true);
  assert.equal(check('action', {}, 'x').skip, true);
});

test('rule 7 rows: each sub-field by its type, `max`, the path down to the row and its field', () => {
  const rows = { rows: { max: 2, fields: [{ key: 'name', type: 'text', label: 'Nom', constraints: { required: true, maxLength: 4 } }, { key: 'phone', type: 'text', label: 'Tél.' }] } };
  assert.deepEqual(check('rows', rows, [{ name: ' Ada ', phone: '' }]), { value: [{ name: 'Ada' }] });
  assert.deepEqual(check('rows', rows, [{ name: 'Ada' }, { name: 'Abcde' }]).errors, { 'f.1.name': 'Nom : 4 caractères au plus.' });
  assert.equal(check('rows', rows, [{ name: 'a' }, { name: 'b' }, { name: 'c' }]).errors.f, 'Champ : 2 au plus.');
  assert.deepEqual(check('rows', rows, ['x']).errors, { 'f.0': 'Champ : une ligne est invalide.' });
  assert.deepEqual(check('rows', rows, null), { value: [] });
});

test('rule 7 moduleList: a permutation of the offered keys, the locked ones on', () => {
  const def = { catalogue: { MODULES: [{ key: 'a', label: { fr: 'A' } }, { key: 'b', label: { fr: 'B' } }] } };
  assert.deepEqual(check('moduleList', def, [{ key: 'b', on: false }, { key: 'a', on: true }]), { value: [{ key: 'b', on: false, order: 0 }, { key: 'a', on: true, order: 1 }] });
  assert.equal(check('moduleList', def, [{ key: 'b', on: true }, { key: 'a', on: false }]).errors.f, '« A » est toujours affiché.');
});

test('rule 7 position: a trimmed text, the subject’s own `check` judging the coordinates', () => {
  assert.deepEqual(check('position', {}, ' 45.1, 4.6 '), { value: '45.1, 4.6' });
  assert.equal(check('position', { constraints: { required: true } }, '').errors.f, 'Champ : à renseigner.');
});

test('rule 7 media: a photo that exists; the picker lists and uploads through its own operations', async () => {
  const studio = await startStudio({ api: { uploadsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'gf-studio-fields-')) } });
  try {
    const m = studio.db.prepare("INSERT INTO guest_media (path, width, height, createdAt) VALUES ('guest-app/a.webp', 1600, 1000, '2099-01-01T00:00:00.000Z')").run().lastInsertRowid;
    assert.deepEqual((await studio.put('lodging', 1, 'infos', { heroMediaId: 999 })).body.errors, { heroMediaId: 'Une photo est introuvable.' });
    assert.deepEqual((await studio.put('lodging', 1, 'infos', { heroMediaId: 'x' })).body.errors, { heroMediaId: 'La photo est invalide.' });
    assert.equal((await studio.put('lodging', 1, 'infos', { heroMediaId: Number(m) })).status, 200);
    const list = await studio.op('lodging', 1, 'heroMediaId', 'list');
    assert.deepEqual(list.body.media.map((x) => [x.id, x.sizes[800]]), [[Number(m), '/uploads/guest-app/a-800.webp']]);
    const screen = (await studio.screen('lodging', 1, 'infos')).body;
    assert.deepEqual(screen.media.map((x) => x.id), [Number(m)], 'the screen carries the library the picker shows');
    const form = new FormData();
    form.append('file', new Blob([await sharp({ create: { width: 1600, height: 1000, channels: 3, background: '#285' } }).png().toBuffer()], { type: 'image/png' }), 'p.png');
    form.append('altFr', 'Une photo');
    const sent = await fetch(`${studio.base}${STUDIO}/subjects/lodging/1/fields/heroMediaId/ops/upload`, { method: 'POST', body: form });
    const created = await sent.json();
    assert.deepEqual([sent.status, created.media.altFr, created.media.width], [200, 'Une photo', 1600]);
    const bad = new FormData();
    bad.append('file', new Blob(['not an image'], { type: 'text/plain' }), 'x.txt');
    assert.equal((await fetch(`${studio.base}${STUDIO}/subjects/lodging/1/fields/heroMediaId/ops/upload`, { method: 'POST', body: bad })).status, 400);
  } finally { await studio.close(); }
});

test('rule 8 mediaLibrary: the alt texts are saved through an operation, bounded at 200', async () => {
  const studio = await startStudio();
  try {
    const id = studio.db.prepare("INSERT INTO guest_media (path, width, height, createdAt) VALUES ('guest-app/a.webp', 1000, 800, '2099-01-01T00:00:00.000Z')").run().lastInsertRowid;
    const library = studio.fieldOf((await studio.screen('establishment', 'main', 'photos')).body, 'media');
    assert.deepEqual([library.value.length, library.props.minWidth, library.props.maxAltLength], [1, 1200, 200]);
    const saved = await studio.op('establishment', 'main', 'media', 'saveAlt', { id, altFr: 'Terrasse', altEn: 'Terrace' });
    assert.deepEqual([saved.status, saved.body.media.altFr, saved.body.media.altEn], [200, 'Terrasse', 'Terrace']);
    const long = await studio.op('establishment', 'main', 'media', 'saveAlt', { id, altFr: 'x'.repeat(201) });
    assert.deepEqual([long.status, long.body.message], [400, 'Le texte alternatif fait au plus 200 caractères.']);
    assert.equal((await studio.op('establishment', 'main', 'media', 'saveAlt', { id: 999, altFr: 'a' })).status, 404);
  } finally { await studio.close(); }
});

test('rule 8 bookletPages: pages and blocks are written through operations, with today’s validation, each answering the fresh value', async () => {
  const studio = await startStudio();
  try {
    const { op, screen, fieldOf } = studio;
    const booklet = (type, id) => screen(type, id, 'livret').then((r) => fieldOf(r.body, 'booklet'));
    const created = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'bienvenue', title: { fr: 'Bienvenue', en: 'Welcome' } });
    assert.equal(created.status, 200);
    assert.deepEqual([created.body.page.slug, created.body.value.pages.map((p) => p.slug)], ['bienvenue', ['bienvenue']]);
    const duplicate = await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'bienvenue', title: { fr: 'Encore' } });
    assert.deepEqual([duplicate.status, duplicate.body.message], [409, 'Une page de ce livret porte déjà cette adresse.']);
    assert.equal((await op('lodging', 1, 'booklet', 'pageCreate', { slug: 'Mauvaise Adresse', title: { fr: 'X' } })).status, 400);
    const pageId = created.body.page.id;
    const block = await op('lodging', 1, 'booklet', 'blockCreate', { pageId, type: 'text', data: { html: { fr: '<p>Le calme après 22 h.</p>', en: '<p>Quiet.</p>' } } });
    assert.equal(block.status, 200);
    assert.equal((await op('lodging', 1, 'booklet', 'blockCreate', { pageId, type: 'nope', data: {} })).status, 400);
    const read = await op('lodging', 1, 'booklet', 'pageRead', { pageId });
    assert.deepEqual([read.body.page.blocks.length, read.body.page.blocks[0].type], [1, 'text']);
    const updated = await op('lodging', 1, 'booklet', 'pageUpdate', { pageId, title: { fr: 'Bienvenue chez nous' } });
    assert.equal(updated.body.page.title.fr, 'Bienvenue chez nous');
    const edited = await op('lodging', 1, 'booklet', 'blockUpdate', { blockId: block.body.block.id, data: { html: { fr: '<p>Calme.</p>', en: '<p>Calm.</p>' } } });
    assert.equal(edited.status, 200);
    assert.equal((await op('lodging', 1, 'booklet', 'blockOrder', { pageId, blockIds: [block.body.block.id] })).status, 200);
    // publish makes the booklet « à jour »; order and visibility go through `reorder`
    assert.equal((await booklet('lodging', 1)).value.upToDate, false);
    const published = await op('lodging', 1, 'booklet', 'publish');
    assert.deepEqual([published.status, published.body.value.upToDate, Boolean(published.body.value.version)], [200, true, true]);
    const hidden = await op('lodging', 1, 'booklet', 'reorder', { pages: [{ pageId, sortOrder: 0, published: false }] });
    assert.deepEqual([hidden.body.value.pages[0].published, hidden.body.value.upToDate], [false, false]);
    assert.equal((await op('lodging', 1, 'booklet', 'reorder', { pages: [] })).status, 400);
    // sharing: a bath places a page of the library, and stops placing it
    const bathProps = (await booklet('bath', 5)).props;
    assert.deepEqual([bathProps.mode, bathProps.library.map((p) => p.slug), bathProps.targets.map((t) => t.key)], ['place', ['bienvenue'], ['lodging:2', 'lodging:1', 'bath:5']]);
    const shared = await op('bath', 5, 'booklet', 'share', { pageId, target: 'bath:5' });
    assert.deepEqual([shared.status, shared.body.value.pages.map((p) => p.slug)], [200, ['bienvenue']]);
    const shareWithLodging = await op('lodging', 1, 'booklet', 'share', { pageId, target: 'lodging:2' });
    assert.equal(shareWithLodging.status, 200);
    assert.equal((await op('bath', 5, 'booklet', 'unshare', { pageId, target: 'bath:5' })).status, 200);
    assert.equal((await op('bath', 5, 'booklet', 'unshare', { pageId, target: 'bath:5' })).status, 404);
    assert.equal((await op('lodging', 1, 'booklet', 'share', { pageId, target: 'nowhere:1' })).status, 400);
    const copy = await op('lodging', 1, 'booklet', 'duplicate', { pageId, target: 'lodging:2' });
    assert.notEqual(copy.status, 500);
    const found = await op('lodging', 1, 'booklet', 'search', { q: 'calme' });
    assert.equal(found.status, 200);
    assert.equal((await op('lodging', 1, 'booklet', 'blockDelete', { blockId: block.body.block.id })).status, 200);
    assert.equal((await op('lodging', 1, 'booklet', 'pageDelete', { pageId })).status, 200);
    assert.equal((await op('lodging', 1, 'booklet', 'pageRead', { pageId })).status, 404);
  } finally { await studio.close(); }
});

test('rule 8 places: the list, the dialog’s refusals by field, the publish switch and the removal go through operations', async () => {
  const studio = await startStudio();
  try {
    const { op, screen, fieldOf } = studio;
    const view = fieldOf((await screen('establishment', 'main', 'pratique')).body, 'places');
    assert.deepEqual([view.props.dialog.nameFr.maxLength, view.value.categories.length > 0, view.value.groups.length >= 0], [80, true, true]);
    const refused = await op('establishment', 'main', 'places', 'create', { place: { category: 'dechets', nameFr: '' } });
    assert.equal(refused.status, 422);
    assert.equal(refused.body.code, 'INVALID_PLACE');
    assert.ok(Object.keys(refused.body.errors).every((k) => k.startsWith('places.')));
    assert.ok(refused.body.errors['places.nameFr']);
    const category = view.value.categories.find((c) => !['dechets', 'carburant'].includes(c.key)).key;
    const place = {
      category, nameFr: 'Boulangerie', commune: 'Satillieu', position: '45.1502, 4.6151', driveMinutes: 5, hours: null, published: true,
    };
    const created = await op('establishment', 'main', 'places', 'create', { place });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.place.nameFr, 'Boulangerie');
    assert.equal(created.body.value.groups.flatMap((g) => g.places).length, 1);
    const id = created.body.place.id;
    const hidden = await op('establishment', 'main', 'places', 'publish', { id, published: false });
    assert.equal(hidden.body.place.published, false);
    assert.equal((await op('establishment', 'main', 'places', 'update', { id, place: { ...place, nameFr: 'Boulangerie du bourg' } })).body.place.nameFr, 'Boulangerie du bourg');
    const gone = await op('establishment', 'main', 'places', 'remove', { id });
    assert.equal(gone.body.value.groups.flatMap((g) => g.places).length, 0);
    const missing = await op('establishment', 'main', 'places', 'remove', { id });
    assert.deepEqual([missing.status, missing.body.code, missing.body.message], [404, 'PLACE_NOT_FOUND', 'Ce lieu n’existe plus.']);
  } finally { await studio.close(); }
});

test('rule 8 demoLink and posters: « Régénérer » through an operation; without the app’s address, nothing to show and nothing to print', async () => {
  const none = await startStudio();
  try {
    const link = none.fieldOf((await none.screen('establishment', 'main', 'application')).body, 'demoLink');
    assert.deepEqual([link.value, link.props.unavailable], [null, 'Adresse de l’app clients à renseigner dans Paramètres › Plugins.']);
    assert.equal((await none.op('establishment', 'main', 'demoLink', 'regenerate')).status, 409);
    const posters = none.fieldOf((await none.screen('establishment', 'main', 'application')).body, 'posters');
    assert.equal('hostMissing' in posters.props, false);
  } finally { await none.close(); }

  const studio = await startStudio({ api: { guestHost: 'sejour.example.test' } });
  try {
    const { op, screen, fieldOf, put } = studio;
    const first = fieldOf((await screen('establishment', 'main', 'application')).body, 'demoLink').value;
    assert.match(first.url, /^https:\/\/sejour\.example\.test\/d\//);
    assert.ok(first.qrDataUri.startsWith('data:image/png'));
    const again = await op('establishment', 'main', 'demoLink', 'regenerate');
    assert.deepEqual([again.status, again.body.value.url === first.url, again.body.message], [200, false, 'Nouveau lien : l’ancien ne s’ouvre plus.']);
    const out = fieldOf((await screen('establishment', 'main', 'application')).body, 'posters').value;
    assert.deepEqual(out.map((p) => [p.id, p.enabled, p.posterUrl]), [['2', false, null], ['1', false, null]]);
    assert.equal((await op('establishment', 'main', 'posters', 'regenerate', { id: '1' })).status, 409, 'a lodging out of the app has no QR');
    await put('lodging', 1, 'infos', { enabled: true });
    const code = () => studio.db.prepare('SELECT lodgingCode FROM guest_app_lodgings WHERE propertyId = 1').get().lodgingCode;
    const before = code();
    const regenerated = await op('establishment', 'main', 'posters', 'regenerate', { id: '1' });
    assert.equal(regenerated.status, 200);
    assert.notEqual(code(), before);
    assert.equal(regenerated.body.message, 'Nouveau QR pour La Granja : nouvelle affiche à imprimer, l’ancienne ne mène plus à l’app.');
    assert.equal(regenerated.body.value.find((p) => p.id === '1').posterUrl, '/api/guest-app/lodgings/1/qr-poster.pdf');
    assert.equal((await op('establishment', 'main', 'posters', 'regenerate', { id: '99' })).status, 404);
  } finally { await studio.close(); }
});

test('rule 8: the Soliomap button is an action of the application screen — refused without an address, a fresh screen with one', async () => {
  const feed = { activities: async () => [{ id: 1 }], lastSync: () => null, refresh: async () => [{ id: 1 }] };
  const studio = await startStudio({ api: { soliomapFeed: feed } });
  try {
    studio.settings.set('soliomapUrl', 'https://map.example.test');
    const none = await studio.act('establishment', 'main', 'application', 'syncSoliomap');
    assert.equal(none.status, 200, 'with an address the sync runs');
    assert.ok(none.body.screen.sections.some((s) => s.key === 'data'));
    studio.settings.set('soliomapUrl', '');
    const refused = await studio.act('establishment', 'main', 'application', 'syncSoliomap');
    assert.deepEqual([refused.status, refused.body.code], [409, 'NO_SOLIOMAP']);
    assert.equal((await studio.act('establishment', 'main', 'application', 'nope')).status, 404);
    assert.equal((await studio.act('establishment', 'main', 'service', 'syncSoliomap')).status, 404, 'an action belongs to its screen');
  } finally { await studio.close(); }
});

test('rule 8: an operation the field’s type does not know, or a field the subject does not have, answers 404 OP_NOT_FOUND', async () => {
  const studio = await startStudio();
  try {
    assert.equal((await studio.op('lodging', 1, 'booklet', 'hack')).body.code, 'OP_NOT_FOUND');
    assert.equal((await studio.op('lodging', 1, 'nothing', 'list')).body.code, 'OP_NOT_FOUND');
    assert.equal((await studio.op('lodging', 1, 'wifi.network', 'list')).body.code, 'OP_NOT_FOUND', 'a simple type has no operation');
    assert.equal((await studio.op('lodging', 1, 'constructor', 'list')).body.code, 'OP_NOT_FOUND');
    assert.equal((await studio.op('lodging', 1, 'booklet', 'constructor')).body.code, 'OP_NOT_FOUND');
    assert.equal((await studio.op('sauna', 1, 'booklet', 'publish')).body.code, 'SUBJECT_UNAVAILABLE');
  } finally { await studio.close(); }
});

test('rule 7 shopItems and homeBlocks carry their words, limits and links in the descriptor — the Studio writes none', async () => {
  const studio = await startStudio();
  try {
    addOption(studio.db, { id: 10, title: 'Bière', price: 6 });
    sell(studio.db, 'option', 10);
    const items = studio.fieldOf((await studio.screen('lodging', 1, 'boutique')).body, 'items');
    assert.deepEqual([items.props.constraints.shortDescription.maxLength, items.props.constraints.maxQuantity, items.props.labels.sold, items.props.links.option], [140, { min: 1, max: 50 }, 'Vendu dans l’app', '/parametres/options-ressources']);
    assert.deepEqual([items.value[0].link, items.value[0].sold], ['/parametres/options-ressources', true]);
    const blocks = studio.fieldOf((await studio.screen('lodging', 1, 'domotique')).body, 'blocks');
    assert.deepEqual(blocks.value.map((b) => b.kind), ['outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid']);
    assert.equal(blocks.props.channel.state, 'off');
    assert.deepEqual([blocks.props.texts.rooms.max, blocks.props.texts.outdoor.title, blocks.props.channel.link.to], [8, 'Extérieur', '/parametres/plugins']);
    assert.equal('integrationsLink' in blocks.props, false);
  } finally { await studio.close(); }
});
