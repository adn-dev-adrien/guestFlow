// specs/guest-app/guest-app-estate-map.md §7 — the card rules, the four new blocks, the cards kept for the arrival day (Paris time).
const test = require('node:test');
const assert = require('node:assert/strict');
const { paris } = require('./guestAppFixtures');
const { ESTATE, card } = require('./guestAppEstateFixtures');
const { DEFAULT_VIEW, guestPayload, validateCard } = require('../estateCards');
const { mediaIdsOf, validateBlockData, videoIdsOf } = require('../bookletBlocks');
const stayModules = require('../modules');
const bathModules = require('../bathModules');
const { guestCsp, studioCsp } = require('../appHosting');

const fr = (text) => ({ fr: text });
const judge = (over) => validateCard(card(over), { estate: ESTATE });
const fieldsOf = (result) => result.errors.map((e) => e.field);

test('rule 13: a card gets the default view, and its first photo as cover', () => {
  const { card: stored } = judge({ blocks: [{ type: 'image', data: { mediaId: 4 } }, { type: 'image', data: { mediaId: 5 } }] });
  assert.deepEqual([stored.zoom, stored.bearing, stored.pitch], [DEFAULT_VIEW.zoom, 0, 56]);
  assert.equal(stored.coverMediaId, 4);
  assert.equal(stored.fromArrival, false);
});

test('rules 13-16: every refused field is reported at once', () => {
  const result = judge({
    title: { fr: 'x'.repeat(81) }, teaser: { fr: 'x'.repeat(121) }, view: { zoom: 40, bearing: 0, pitch: 0 }, blocks: [{ type: 'wifi', data: {} }, { type: 'text', data: {} }],
  });
  assert.deepEqual(fieldsOf(result), ['title', 'teaser', 'view', 'blocks[0]', 'blocks[1]']);
  assert.deepEqual(fieldsOf(judge({ extra: 1 })), ['card']);
});

test('edge case: a position more than 5 km from the establishment is refused; none at all is a card to place', () => {
  assert.deepEqual(fieldsOf(judge({ lat: ESTATE.lat + 0.1 })), ['position']);
  const { card: unplaced } = judge({ lat: null, lng: null });
  assert.equal(unplaced.lat, null);
});

test('rule 14: the limits of the four new blocks', () => {
  const refused = (type, data) => assert.equal(typeof validateBlockData(type, data).error, 'string', `${type} ${JSON.stringify(data).slice(0, 80)}`);
  const portrait = { mediaId: 1, name: 'Vanille' };
  assert.ok(validateBlockData('portraits', { items: Array(60).fill(portrait) }).data);
  refused('portraits', { items: Array(61).fill(portrait) });
  refused('portraits', { items: [{ mediaId: 1 }] });
  const step = { date: fr('Avant'), title: fr('La grange') };
  assert.deepEqual(validateBlockData('timeline', { steps: [step] }).data.steps[0].mediaIds, []);
  refused('timeline', { steps: Array(41).fill(step) });
  refused('timeline', { steps: [{ ...step, mediaIds: Array(13).fill(1) }] });
  refused('timeline', { steps: [{ title: fr('Sans date') }] });
  refused('beforeAfter', { beforeId: 1 });
  refused('video', { posterId: 1 });
  assert.deepEqual(mediaIdsOf('video', { mediaId: 9, posterId: 2 }), [2]);
  assert.deepEqual(videoIdsOf('video', { mediaId: 9, posterId: 2 }), [9]);
});

const stored = (over) => ({
  id: 1, ...judge({}).card, ...over,
});
const payload = (cards, { arrivalDate, now }) => guestPayload(cards, {
  center: ESTATE, arrivalDate, now, lang: 'fr', mediaOf: () => null, canFollow: () => true,
});

test('rules 12a-12c: a card kept for the arrival is locked at 23:59 the eve and open at 00:00, in winter and summer time', () => {
  const kept = [stored({ fromArrival: true }), stored({ id: 2 })];
  [['2099-01-15', '2099-01-14', '+01:00'], ['2099-07-15', '2099-07-14', '+02:00']].forEach(([arrivalDate, eve, offset]) => {
    const at = (day, time) => new Date(`${day}T${time}:00${offset}`);
    const [locked, open] = payload(kept, { arrivalDate, now: at(eve, '23:59') }).cards;
    assert.deepEqual(Object.keys(locked).sort(), ['cover', 'id', 'lat', 'lng', 'locked', 'opensAt', 'title']);
    assert.equal(locked.opensAt, `${arrivalDate}T00:00:00${offset}`);
    assert.equal(open.locked, false);
    assert.equal(payload(kept, { arrivalDate, now: at(arrivalDate, '00:00') }).cards[0].locked, false);
  });
  assert.equal(payload(kept, { arrivalDate: null, now: paris('2099-01-01', '12:00') }).cards[0].locked, false, 'a visitor reads on the spot');
});

test('rules 1, 2: the module needs one online card, for a stay, a visitor and « Mon bain »', () => {
  const keys = (facts, mode) => stayModules.shownModules(null, facts, mode).map((m) => m.key);
  assert.ok(!keys({ onlineEstateCards: 0 }, 'stay').includes('estate'));
  ['stay', 'preArrival', 'visitor'].forEach((mode) => assert.ok(keys({ onlineEstateCards: 1 }, mode).includes('estate'), mode));
  ['before', 'session', 'ended'].forEach((mode) => assert.ok(bathModules.shownModules(null, { onlineEstateCards: 1 }, mode).some((m) => m.key === 'estate'), mode));
});

test('rule 3: the guest app and the Studio may fetch the orthophotos and the elevation tiles', () => {
  [guestCsp(), studioCsp()].forEach((csp) => assert.match(csp, /connect-src 'self' https:\/\/data\.geopf\.fr https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/;/));
});
