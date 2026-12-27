// specs/guest-app/guest-app-local-amenities.md rule 28 — « Horaires non renseignés » is said only in a category where some place has hours.
const test = require('node:test');
const assert = require('node:assert/strict');
const { paris } = require('./guestAppFixtures');
const places = require('../places');

const SPEC = 'specs/guest-app/guest-app-local-amenities.md';
const ESTATE = { lat: 45.16369, lng: 4.63184 };
const NOW = paris('2099-07-07', '12:00');
const everyDay = (ranges) => Array.from({ length: 7 }, () => ranges.map((r) => [...r]));
const stored = (id, over) => ({ id, ...places.validatePlace(over).place, verifiedOn: '2099-07-07' });
const bakery = (id, over = {}) => stored(id, { category: 'boulangerie', nameFr: `Boulangerie ${id}`, commune: 'Satillieu', position: '45.15123, 4.6163', driveMinutes: 4, ...over });
const wasteBin = (id) => stored(id, { category: 'dechets', nameFr: `Point ${id}`, commune: 'Satillieu', position: '45.1502, 4.6151', driveMinutes: 5, wasteKind: 'point', accepts: ['verre'] });

test(`${SPEC} rule 28: a category where no place has hours carries no « non renseignés » line`, () => {
  const { places: shown } = places.guestPayload([wasteBin(1), wasteBin(2)], { estate: ESTATE, now: NOW });
  shown.forEach((p) => assert.deepEqual([p.open.state, p.open.label, p.open.until], ['unknown', null, null]));
});

test(`${SPEC} rule 28: where some place of the category has hours, the one without still says so, never claiming to be open`, () => {
  const { places: shown } = places.guestPayload([bakery(1, { hours: everyDay([[420, 1140]]) }), bakery(2), wasteBin(3)], { estate: ESTATE, now: NOW });
  const byId = Object.fromEntries(shown.map((p) => [p.id, p]));
  assert.equal(byId[1].open.state, 'open');
  assert.deepEqual([byId[2].open.state, byId[2].open.label], ['unknown', 'Horaires non renseignés']);
  assert.equal(byId[3].open.label, null, 'the waste category has none');
});
