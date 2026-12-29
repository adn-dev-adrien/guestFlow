// specs/guest-app/guest-app-studio-subject-interface.md rules 3, 4, 6, 9, 15 — the screens GuestFlow describes: the sidebar (`GET /studio/subjects`), then for the lodging, the bath and the
// establishment every screen with its sections and fields, the values coming with the screen, every word the server's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const {
  startStudio, sell, addOption, setEstate,
} = require('./studioFixtures');
const registry = require('../../sdk/registry');

const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

const keys = (screen) => screen.sections.flatMap((s) => s.fields.map((f) => f.key));

test('rule 15: the sidebar lists the places — lodgings, then baths — then the settings, each instance with its state and each subject its screens', run(async ({ call, db }) => {
  const { body, status } = await call('GET', '/api/guest-app/studio/subjects');
  assert.equal(status, 200);
  assert.deepEqual(body.groups.map((g) => [g.key, g.title, g.subjects.map((s) => s.type)]), [['places', 'Lieux', ['lodging', 'bath']], ['settings', 'Réglages', ['establishment']]]);
  const [lodging, bath] = body.groups[0].subjects;
  assert.deepEqual(lodging.instances.map((i) => [i.id, i.name, i.enabled, i.stateLabel]), [['2', 'L\'Estiva', false, 'Hors application'], ['1', 'La Granja', false, 'Hors application']]);
  assert.deepEqual(lodging.screens.map((s) => s.key), ['modules', 'infos', 'livret', 'boutique', 'domotique', 'couchages']);
  assert.deepEqual(bath.screens.map((s) => [s.key, s.title]), [['modules', 'Modules'], ['infos', 'Infos du bain'], ['livret', 'Livret']]);
  assert.equal(lodging.slug, 'logement');
  assert.equal(bath.slug, 'bain');
  const establishment = body.groups[1].subjects[0];
  assert.deepEqual([establishment.slug, establishment.singleton, establishment.instances, establishment.screens.map((s) => s.title)], ['etablissement', true, [], ['Service', 'Pratique', 'Le domaine', 'Application', 'Recharge VE', 'Photos']]);
  db.prepare("INSERT INTO guest_app_subject_values (type, instanceId, valuesJson) VALUES ('lodging', '1', ?)").run(JSON.stringify({ enabled: true }));
  const again = (await call('GET', '/api/guest-app/studio/subjects')).body.groups[0].subjects[0].instances.find((i) => i.id === '1');
  assert.deepEqual([again.enabled, again.stateLabel], [true, null]);
}));

test('rules 3, 4, 6: a lodging’s Infos open on guest-app’s « Application » section, then the core’s Wifi and the estate’s Contacts, read-only', run(async ({ screen, fieldOf }) => {
  const { body } = await screen('lodging', 1, 'infos');
  assert.deepEqual([body.title, body.chip, body.save, body.preview, body.previewTitle], ['Infos du logement', 'La Granja', 'bar', 'home', 'Aperçu · La Granja']);
  assert.deepEqual(body.sections.map((s) => [s.key, s.title]), [['enabled', 'Application clients pour ce logement'], ['presentation', 'Présentation'], ['wifi', 'Wifi'], ['contacts', 'Contacts']]);
  const [enabled, presentation, wifi] = body.sections;
  assert.equal(enabled.toggle, 'enabled');
  assert.match(enabled.description.off, /Retrouver mon séjour/);
  assert.equal(enabled.fields[0].label, 'Application clients pour La Granja');
  const name = fieldOf(body, 'name');
  assert.deepEqual([name.type, name.value, name.readOnly, name.link], ['readOnly', 'La Granja', true, { label: 'Modifier dans GuestFlow', to: '/properties' }]);
  const hero = fieldOf(body, 'heroMediaId');
  assert.deepEqual([hero.type, hero.label, hero.props.ratio, hero.help], ['media', 'Photo d’accueil', '4:5', '4:5 sur téléphone, 16:9 sur ordinateur. Sans photo : la vue aérienne du domaine.']);
  assert.equal(presentation.fields.length, 2);
  assert.equal(wifi.toggle, 'wifi.available');
  assert.equal(wifi.offNote, 'Pas de wifi : pas de tuile Wifi, et le livret affiche le message « Pas de wifi ».');
  const network = fieldOf(body, 'wifi.network');
  assert.deepEqual([network.constraints, network.visibleWhen], [{ required: true, maxLength: 64, requiredMessage: 'Le nom du réseau est obligatoire quand le wifi est disponible.' }, { field: 'wifi.available', equals: true }]);
  assert.equal(fieldOf(body, 'wifi.password').constraints.maxLength, 128);
  assert.equal(fieldOf(body, 'wifi.note').constraints.maxLength, 200);
  const contacts = fieldOf(body, 'contacts');
  assert.deepEqual([contacts.type, contacts.readOnly, contacts.value, contacts.link], ['readOnly', true, '—', { label: 'Modifier dans Paramètres', to: '/settings/etablissement' }]);
}));

test('rules 3, 4: a bath’s Infos gain a Contacts section, and the end screen’s two addresses; no wifi, no name link', run(async ({ screen, fieldOf }) => {
  const { body } = await screen('bath', 5, 'infos');
  assert.deepEqual(body.sections.map((s) => [s.key, s.title]), [['enabled', 'Application « Mon bain »'], ['presentation', 'Présentation'], ['contacts', 'Contacts'], ['adresses', 'Écran de fin de séance']]);
  assert.equal(body.sections[0].offNote, 'Coupé : pas de lien, pas de clé de portail ajoutée, rien dans les e-mails.');
  assert.equal(fieldOf(body, 'heroMediaId').props.ratio, '3:2');
  assert.equal(fieldOf(body, 'name'), undefined);
  const contacts = fieldOf(body, 'contacts');
  assert.deepEqual([contacts.type, contacts.value, contacts.link.to], ['readOnly', '—', '/settings/etablissement']);
  const gift = fieldOf(body, 'giftUrl');
  assert.deepEqual([gift.type, gift.label, gift.help], ['url', 'Adresse des bons cadeaux', '« Offrir un bon cadeau », sur l’écran de fin. Une adresse commençant par https://. Vide : l’action n’est pas proposée.']);
  assert.equal(fieldOf(body, 'bookUrl').label, 'Adresse de la réservation du bain');
}));

test('rules 4, 20: Modules is the module catalogue filtered by what the subject offers — the server’s labels, hints and icons, a locked module on, a missing prerequisite explained', run(async ({ screen, fieldOf }) => {
  const lodging = fieldOf((await screen('lodging', 1, 'modules')).body, 'modules');
  assert.equal(lodging.type, 'moduleList');
  assert.deepEqual(lodging.value.map((m) => m.key), ['gate', 'wifi', 'shop', 'bath', 'soliomap', 'places', 'estate', 'comeToEstate', 'booklet', 'orders', 'contacts', 'home', 'evCharging']);
  const booklet = lodging.value.find((m) => m.key === 'booklet');
  assert.deepEqual([booklet.label, booklet.labelEn, booklet.icon, booklet.locked, booklet.tile], ['Livret', 'Guide', 'booklet', false, true]);
  assert.equal(lodging.value.find((m) => m.key === 'orders').tile, false, 'orders is the tab bar’s, never a tile');
  const toEstate = lodging.value.find((m) => m.key === 'comeToEstate');
  assert.deepEqual([toEstate.label, toEstate.on, toEstate.tile, toEstate.icon, toEstate.hint], ['Venir au domaine', true, false, 'directions', 'Une carte sur l’accueil, de deux jours avant l’arrivée jusqu’à l’arrivée. Pas de tuile.']);
  assert.equal(toEstate.warning, 'Sans carte tant que le nom et la position manquent (Paramètres › Établissement).', 'on, but no destination in Réglages');
  assert.equal(lodging.value.find((m) => m.key === 'contacts').label, 'Urgences & contacts', 'the server’s word, not the Studio’s « Urgences »');
  const shop = lodging.value.find((m) => m.key === 'shop');
  assert.equal(shop.warning, 'Sans tuile tant qu’aucun article n’est en vente.');
  assert.equal(lodging.value.find((m) => m.key === 'orders').warning, null);
  assert.equal(lodging.props.offHint, 'Coupé pour ce logement.');

  const bath = fieldOf((await screen('bath', 5, 'modules')).body, 'modules');
  assert.deepEqual(bath.value.map((m) => [m.key, m.on, m.locked]), [['session', true, true], ['gate', true, false], ['shop', true, false], ['comeToEstate', true, false], ['booklet', true, false], ['estate', true, false], ['orders', true, false], ['contacts', false, false]]);
  assert.equal(bath.value.find((m) => m.key === 'booklet').label, 'Livret');
  assert.equal(bath.value.find((m) => m.key === 'contacts').warning, null, 'a module that is off warns of nothing');
  assert.equal(bath.props.offHint, 'Coupé pour ce bain.');
}));

test('rule 20: a module on without its prerequisite carries the warning, and the warning leaves with the prerequisite', run(async ({ screen, fieldOf, db, put }) => {
  addOption(db, { id: 10, title: 'Bière', price: 5 });
  assert.equal(fieldOf((await screen('lodging', 1, 'modules')).body, 'modules').value.find((m) => m.key === 'shop').warning !== null, true);
  sell(db, 'option', 10);
  assert.equal(fieldOf((await screen('lodging', 1, 'modules')).body, 'modules').value.find((m) => m.key === 'shop').warning, null);
  await put('lodging', 1, 'infos', { 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': '', 'wifi.note': '' });
  assert.equal(fieldOf((await screen('lodging', 1, 'modules')).body, 'modules').value.find((m) => m.key === 'wifi').warning, null);
}));

test('rule 4: Livret, Boutique and Domotique are guest-app’s, named by `capabilities`; the bath has the booklet alone', run(async ({ screen, fieldOf }) => {
  const livret = (await screen('lodging', 1, 'livret')).body;
  assert.deepEqual([livret.save, livret.preview, keys(livret), livret.actions.map((a) => a.key)], ['immediate', 'page', ['booklet'], ['publish']]);
  assert.equal(fieldOf(livret, 'booklet').props.mode, 'author');
  const bathLivret = (await screen('bath', 5, 'livret')).body;
  assert.equal(fieldOf(bathLivret, 'booklet').props.mode, 'place');
  assert.equal(bathLivret.sections[0].title, null);
  assert.equal((await screen('bath', 5, 'boutique')).status, 404);
  assert.equal((await screen('bath', 5, 'domotique')).status, 404);
  const boutique = (await screen('lodging', 1, 'boutique')).body;
  assert.deepEqual([boutique.save, boutique.preview, keys(boutique)], ['bar', 'shop', ['items']]);
  const domotique = (await screen('lodging', 1, 'domotique')).body;
  assert.deepEqual([domotique.save, domotique.preview, keys(domotique)], ['bar', 'smartHome', ['blocks']]);
  assert.equal(fieldOf(domotique, 'blocks').props.texts.lights.max, 6);
}));

test('rules 3, 26: the establishment is a singleton of four screens, no chip, its words the server’s', run(async ({ screen, fieldOf }) => {
  const service = (await screen('establishment', 'main', 'service')).body;
  assert.deepEqual([service.title, service.chip, service.save, service.preview, service.previewTitle], ['Service', null, 'bar', null, null]);
  assert.deepEqual(keys(service), ['fulfilment', 'pickupPlace', 'hoursScope', 'hoursOwn', 'weekly', 'exceptions']);
  assert.deepEqual(fieldOf(service, 'fulfilment').options, [{ value: 'delivery', label: 'Livrées au logement' }, { value: 'pickup', label: 'À retirer' }]);
  assert.deepEqual(fieldOf(service, 'pickupPlace').visibleWhen, { field: 'fulfilment', equals: 'pickup' });
  assert.deepEqual(fieldOf(service, 'hoursScope').options.map((o) => o.label), ['Tous les logements', 'L\'Estiva', 'La Granja']);
  assert.deepEqual(fieldOf(service, 'weekly').props.days.map((d) => d.label), ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']);
  const pratique = (await screen('establishment', 'main', 'pratique')).body;
  assert.deepEqual(keys(pratique), ['places'], 'no destination and no estate position: they are GuestFlow’s (specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 9-10)');
  const application = (await screen('establishment', 'main', 'application')).body;
  assert.deepEqual(keys(application), ['appName', 'guestHost', 'soliomapUrl', 'soliomapEmbed', 'maxOrderTotal', 'soliomapStatus', 'syncSoliomap', 'demoLink', 'posters']);
  assert.equal(fieldOf(application, 'appName').value, 'Domaine Solio');
  assert.equal(fieldOf(application, 'maxOrderTotal').value, 500);
  assert.equal(fieldOf(application, 'maxOrderTotal').constraints.unit, '€');
  assert.equal(fieldOf(application, 'syncSoliomap').type, 'action');
  const photos = (await screen('establishment', 'main', 'photos')).body;
  assert.deepEqual([photos.save, keys(photos), fieldOf(photos, 'media').type], ['none', ['media'], 'mediaLibrary']);
}));

test('rule 9: the values come with the screen — what was saved is what the next read returns', run(async ({ screen, fieldOf, put }) => {
  const saved = await put('lodging', 1, 'infos', {
    enabled: true, 'wifi.available': true, 'wifi.network': 'Granja', 'wifi.password': 'sapin42', 'wifi.note': 'Salon',
  });
  assert.equal(saved.status, 200);
  const { body } = await screen('lodging', 1, 'infos');
  assert.deepEqual([fieldOf(body, 'enabled').value, fieldOf(body, 'wifi.network').value, fieldOf(body, 'wifi.password').value, fieldOf(body, 'wifi.note').value], [true, 'Granja', 'sapin42', 'Salon']);
}));

test('rule 5: the contacts of a lodging and of a bath are the estate’s list, one line each — « Nom · Rôle · Téléphone »', run(async ({ screen, fieldOf, db }) => {
  setEstate(db, { contacts: [{ name: 'Adrien', role: 'Accueil', phone: '0600000000' }, { name: 'Voisin' }] });
  const lodging = fieldOf((await screen('lodging', 1, 'infos')).body, 'contacts');
  assert.deepEqual(lodging.value, ['Adrien · Accueil · 0600000000', 'Voisin']);
  assert.deepEqual(fieldOf((await screen('bath', 5, 'infos')).body, 'contacts').value, ['Adrien · Accueil · 0600000000', 'Voisin']);
}));

test('edge cases: an unknown subject, instance or screen answers 404 with its code; a subject whose plugin is off answers SUBJECT_UNAVAILABLE', run(async ({ screen, call }) => {
  assert.deepEqual([(await screen('sauna', 1, 'modules')).status, (await screen('sauna', 1, 'modules')).body.code], [404, 'SUBJECT_UNAVAILABLE']);
  assert.equal((await screen('lodging', 99, 'modules')).body.code, 'INSTANCE_NOT_FOUND');
  assert.equal((await screen('lodging', 1, 'nope')).body.code, 'SCREEN_NOT_FOUND');
  assert.equal((await screen('establishment', 'other', 'service')).status, 404);
  assert.equal((await call('GET', '/api/guest-app/studio/subjects/bath/5/screens/modules')).status, 200);
}));

test('edge cases: with hourly-resources off, the bath leaves « Lieux » and its open screen answers 404 SUBJECT_UNAVAILABLE', async () => {
  const withoutBath = await startStudio({ subjects: (all) => all.filter((s) => s.type !== 'bath') });
  try {
    const list = (await withoutBath.call('GET', '/api/guest-app/studio/subjects')).body;
    assert.deepEqual(list.groups[0].subjects.map((s) => s.type), ['lodging']);
    const gone = await withoutBath.screen('bath', 5, 'modules');
    assert.deepEqual([gone.status, gone.body.code, gone.body.message], [404, 'SUBJECT_UNAVAILABLE', 'Ce lieu n’est plus proposé dans le Studio']);
  } finally { await withoutBath.close(); registry.reset(); }
});
