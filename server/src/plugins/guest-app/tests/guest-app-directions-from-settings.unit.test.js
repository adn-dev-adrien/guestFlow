// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 8-10 — the destination is the core settings' (name, Google place id, the house's GPS position),
// the Studio holds none of it, and the Pratique map is centred on the GPS position.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio, setEstate, ADMIN } = require('./studioFixtures');
const { freshDb } = require('./guestAppFixtures');
const { destinationOf: coreDestination } = require('../establishmentFacts');
const { destinationOf, cardView } = require('../comeToEstate');
const places = require('../places');

const keys = (screen) => screen.sections.flatMap((s) => s.fields.map((f) => f.key));
const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

test('rule 8: the destination is read from the core settings — name, place id, and the house’s GPS position', () => {
  const db = freshDb();
  assert.equal(destinationOf(coreDestination(db)), null, 'nothing typed in Réglages: no destination');
  setEstate(db, { name: 'Domaine Solio, Satillieu' });
  assert.equal(destinationOf(coreDestination(db)), null, 'a name without a position');
  setEstate(db, { position: '45.1615892, 4.6299588', placeId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' });
  const destination = destinationOf(coreDestination(db));
  assert.deepEqual(destination, { name: 'Domaine Solio, Satillieu', lat: 45.1615892, lng: 4.6299588, placeId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' });
  assert.equal(cardView(destination, 'fr').title, 'Venir au domaine', 'the card’s words and links are what they were');
  setEstate(db, { name: '' });
  assert.equal(destinationOf(coreDestination(db)), null, 'a position without a name');
});

test('rule 8: a database that has no settings table yet reads as no destination, not as a failure', () => {
  const Database = require('better-sqlite3');
  assert.deepEqual(coreDestination(new Database(':memory:')), { name: '', position: '', placeId: '' });
});

test('rule 9: the Pratique screen has no « Venir au domaine » section, not even read-only, and no « Position du domaine »', run(async ({ screen }) => {
  const pratique = (await screen('establishment', 'main', 'pratique')).body;
  assert.deepEqual(keys(pratique), ['places']);
  assert.deepEqual(pratique.sections.map((s) => s.key), ['places']);
}));

test('rule 9: a save naming the destination, the estate position or the contacts is refused field by field, the rest of the draft is not written', run(async ({ put, settings }) => {
  const stale = await put('establishment', 'main', 'pratique', { arrivalName: 'Domaine', arrivalPosition: '45.1, 4.6', arrivalGooglePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM', estatePosition: '45.2, 4.7' });
  assert.equal(stale.status, 422);
  assert.deepEqual(Object.keys(stale.body.errors).sort(), ['arrivalGooglePlaceId', 'arrivalName', 'arrivalPosition', 'estatePosition']);
  assert.equal(stale.body.errors.arrivalName, 'Champ inconnu.');
  assert.equal(settings.get('arrivalName'), null, 'nothing written');
  const mixed = await put('establishment', 'main', 'application', { appName: 'Autre nom', arrivalName: 'Domaine' });
  assert.deepEqual([mixed.status, Object.keys(mixed.body.errors)], [422, ['arrivalName']]);
  assert.notEqual(settings.get('appName'), 'Autre nom', 'all or nothing');
}));

test('rule 9: the former Studio settings route no longer reads or writes them', run(async ({ call }) => {
  const read = await call('GET', `${ADMIN}/studio/settings`);
  assert.equal(read.status, 200);
  ['estatePosition', 'arrivalName', 'arrivalPosition', 'arrivalGooglePlaceId'].forEach((key) => assert.equal(key in read.body, false, key));
  for (const key of ['estatePosition', 'arrivalName', 'arrivalPosition', 'arrivalGooglePlaceId']) {
    // eslint-disable-next-line no-await-in-loop
    const res = await call('PUT', `${ADMIN}/studio/settings`, { [key]: 'x' });
    assert.deepEqual([res.status, res.body.error], [400, 'Réglage inconnu.'], key);
  }
}));

test('rule 10: the Pratique map is centred on the GPS position of Réglages, else on the estate’s default', run(async ({ call, db }) => {
  const centre = async () => (await call('GET', `${ADMIN}/places`)).body.estate;
  assert.deepEqual([(await centre()).lat, (await centre()).lng, (await centre()).position], [places.DEFAULT_ESTATE.lat, places.DEFAULT_ESTATE.lng, '45.16369, 4.63184']);
  setEstate(db, { position: '45.1615892, 4.6299588' });
  assert.deepEqual([(await centre()).position, (await centre()).maxKm], ['45.1615892, 4.6299588', places.MAX_KM]);
  setEstate(db, { position: 'pas une position' });
  assert.equal((await centre()).position, '45.16369, 4.63184', 'an unreadable position falls back to the default');
}));

test('rule 10: a place already saved stays saved when the new centre puts it beyond 15 km; the check applies at its next edit', run(async ({ call, db }) => {
  const bakery = {
    category: 'boulangerie', nameFr: 'Maison Roux', commune: 'Satillieu', position: '45.15123, 4.6163', driveMinutes: 4,
  };
  const made = await call('POST', `${ADMIN}/places`, bakery);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  setEstate(db, { position: '45.4, 4.63' });
  const listed = (await call('GET', `${ADMIN}/places`)).body;
  assert.equal(JSON.stringify(listed).includes('Maison Roux'), true, 'still listed');
  const edit = await call('PUT', `${ADMIN}/places/${made.body.id}`, bakery);
  assert.equal(edit.status, 400);
  assert.match(edit.body.fields.position, /^Ce lieu est à 2\d km du domaine/);
}));
