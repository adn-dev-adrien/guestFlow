// specs/guest-app/guest-app-feedback-4-14.md rules 2-9d, 13-15 — the operator's feedback on 4.14.0: the guest's own bath sessions and the
// opening day, the tiles that open later (locked, opening instants, « new »), the charging glyph, the suggestion's photo and the
// arrival wording. Rule 1 (the dashboard) is the client's. Every clock is injected; the far-future dates are the suite's own.
const test = require('node:test');
const assert = require('node:assert/strict');

const SPEC = 'specs/guest-app/guest-app-feedback-4-14.md';

const sdk = require('../../sdk');
const registry = require('../../sdk/registry');
const bathPlan = require('../bathPlan');
const places = require('../places');
const arrivalTime = require('../arrivalTime');
const { guestCsp, soliomapImageOrigin } = require('../appHosting');
const { lockedMessage } = require('../homeHighlight');
const { readModules, shownModules, tileEntries } = require('../modules');
const { newUntil, tileOpenings } = require('../tileOpenings');
const { pickSuggestion } = require('../soliomapFeed');
const {
  addStay, enable, freshDb, latestStayToken, paris, startApi, stayToken,
} = require('./guestAppFixtures');
const { fakeHome, readingsAt, GRANJA_BLOCKS } = require('./homeFixtures');

const { computeWindow, wallClockToDate } = sdk.coreModule('stayWindow');

const FACTS = {
  gateAccess: true, wifiConfigured: true, soldItems: 1, soldHourlyResources: 1, soliomapUrl: 'https://map.example.test', contactCount: 0, homeReady: true, publishedPlaces: 1,
};
// Domotique is off by default (guest-app-home-automation rule 17): the lodging turned it on.
const STORED = readModules(null).map((m) => (m.key === 'home' ? { ...m, on: true } : m));
const STAY = { startDate: '2099-07-06', endDate: '2099-07-09', checkInTime: '16:00', checkOutTime: '10:00' };

// --- Rules 2-5 : the guest's own sessions and the opening day ---------------------------------------------------

const LINES = [{ resourceId: 71, sessions: [{ date: '2099-07-07', start: '18:00', end: '19:00' }, { date: '2099-07-08', start: '09:00', end: '10:00' }] }, { resourceId: 5, sessions: [{ date: '2099-07-07', start: '10:00', end: '11:00' }] }];

test(`${SPEC} rule 2: the guest's own sessions of the resource ride on their day, with the server's label`, () => {
  const own = bathPlan.ownByDay(LINES, 71, paris('2099-07-06', '12:00'));
  assert.deepEqual(Object.keys(own), ['2099-07-07', '2099-07-08']);
  assert.deepEqual(own['2099-07-07'], [{ id: '2099-07-07|18:00|19:00', start: '18:00', end: '19:00', label: 'Votre séance', movable: true }]);
  assert.equal(bathPlan.ownByDay(LINES, 71, paris('2099-07-06', '12:00'), 'en')['2099-07-07'][0].label, 'Your session');
});

test(`${SPEC} rule 2: a session already over is not listed`, () => {
  assert.deepEqual(Object.keys(bathPlan.ownByDay(LINES, 71, paris('2099-07-07', '19:30'))), ['2099-07-08']);
});

test(`${SPEC} rule 4: a session that has started is drawn but no longer movable`, () => {
  const own = bathPlan.ownByDay(LINES, 71, paris('2099-07-07', '18:30'));
  assert.equal(own['2099-07-07'][0].movable, false);
  assert.equal(own['2099-07-08'][0].movable, true);
});

test(`${SPEC} rule 5: the calendar opens on today when it is a day of the stay, else on the first day — decided by the server`, () => {
  const days = ['2099-07-06', '2099-07-07', '2099-07-08'];
  assert.equal(bathPlan.openingDay(days, '2099-07-07'), '2099-07-07');
  assert.equal(bathPlan.openingDay(days, '2099-07-01'), '2099-07-06', 'before the stay');
  assert.equal(bathPlan.openingDay(days, '2099-07-20'), '2099-07-06', 'after the stay');
  assert.equal(bathPlan.openingDay([], '2099-07-07'), null);
});

// --- Rules 6, 9a, 9b : which tiles, and when they open -----------------------------------------------------------

test(`${SPEC} rule 6: before the window the stay-only tiles whose prerequisites hold are locked, in their place; the others are absent`, () => {
  const opens = { gate: paris('2099-07-06', '13:00'), home: paris('2099-07-06', '17:00') };
  const openings = { now: paris('2099-07-04', '10:00'), at: opens };
  const keys = (facts) => tileEntries(STORED, facts, 'preArrival', 'fr', openings).map((t) => `${t.key}${t.locked ? ':locked' : ''}`);
  assert.deepEqual(keys(FACTS), ['gate:locked', 'wifi', 'shop', 'bath', 'soliomap', 'places', 'booklet', 'home:locked']);
  assert.deepEqual(keys({ ...FACTS, gateAccess: false, homeReady: false }), ['wifi', 'shop', 'bath', 'soliomap', 'places', 'booklet'], 'a prerequisite that fails: no tile at all, not a locked one');
});

test(`${SPEC} rule 6: a locked tile never reaches the shown modules (no route, no tab)`, () => {
  const openings = { now: paris('2099-07-04', '10:00'), at: { gate: paris('2099-07-06', '13:00'), home: paris('2099-07-06', '17:00') } };
  const shown = shownModules(STORED, FACTS, 'preArrival', 'fr', openings).map((m) => m.key);
  assert.ok(!shown.includes('gate') && !shown.includes('home'));
});

test(`${SPEC} rule 9a: Domotique is open from its own instant even while the session is still pre-arrival`, () => {
  const at = { gate: paris('2099-07-06', '13:00'), home: paris('2099-07-06', '12:00') };
  const tile = (now) => tileEntries(STORED, FACTS, 'preArrival', 'fr', { now, at }).find((t) => t.key === 'home');
  assert.equal(tile(paris('2099-07-06', '11:59')).locked, true);
  assert.equal(tile(paris('2099-07-06', '12:00')).locked, undefined);
  assert.ok(shownModules(STORED, FACTS, 'preArrival', 'fr', { now: paris('2099-07-06', '12:30'), at }).some((m) => m.key === 'home'));
});

test(`${SPEC} rule 9a: the gate opens with the stay's Sowel key, Domotique at noon, anything else with the window`, () => {
  const window = computeWindow({ ...STAY, defaultCheckIn: '15:00' });
  const withKey = tileOpenings({ stay: STAY, window, gateKeyStartsAt: paris('2099-07-06', '14:30').toISOString() });
  assert.equal(withKey.gate.toISOString(), paris('2099-07-06', '14:30').toISOString());
  assert.equal(withKey.home.toISOString(), wallClockToDate('2099-07-06', '12:00').toISOString());
  assert.equal(tileOpenings({ stay: STAY, window }).gate.toISOString(), window.start.toISOString(), 'no key read yet: the window start, as before');
});

test(`${SPEC} rule 9a: a key that starts before the window opens the gate with the window, never before`, () => {
  const window = computeWindow(STAY);
  assert.equal(tileOpenings({ stay: STAY, window, gateKeyStartsAt: paris('2099-07-05', '08:00').toISOString() }).gate.toISOString(), window.start.toISOString());
});

test(`${SPEC} rule 9a: Domotique waits for a same-day departure of the lodging that closes after noon`, () => {
  const window = computeWindow(STAY);
  const departing = computeWindow({ startDate: '2099-07-02', endDate: '2099-07-06', checkInTime: '16:00', checkOutTime: '15:00' });
  const home = tileOpenings({ stay: STAY, window, departingWindowEnds: [departing.end] }).home;
  assert.equal(home.toISOString(), departing.end.toISOString());
  assert.equal(home.toISOString(), paris('2099-07-06', '17:00').toISOString(), 'check-out 15:00 + 2 h');
  const early = computeWindow({ startDate: '2099-07-02', endDate: '2099-07-06', checkInTime: '16:00', checkOutTime: '08:00' });
  assert.equal(tileOpenings({ stay: STAY, window, departingWindowEnds: [early.end] }).home.toISOString(), wallClockToDate('2099-07-06', '12:00').toISOString(), 'a departure that closed before noon changes nothing');
});

// --- Rules 7-8 : the toast ----------------------------------------------------------------------------------------

test(`${SPEC} rule 7: the toast says when the tile opens, today or another day, in both languages`, () => {
  const now = paris('2099-07-06', '09:00');
  assert.equal(lockedMessage(paris('2099-07-06', '16:00'), now), "Encore un peu de patience : disponible aujourd'hui dès 16 h.");
  assert.equal(lockedMessage(paris('2099-07-06', '12:00'), now), "Encore un peu de patience : disponible aujourd'hui dès 12 h.");
  assert.equal(lockedMessage(paris('2099-07-06', '16:00'), paris('2099-07-04', '09:00')), 'Encore un peu de patience : disponible lundi 6 juillet dès 16 h.');
  assert.equal(lockedMessage(paris('2099-07-06', '16:00'), now, 'en'), 'Almost there: available today from 4 pm.');
  assert.equal(lockedMessage(paris('2099-07-06', '16:00'), paris('2099-07-04', '09:00'), 'en'), 'Almost there: available on Monday 6 July from 4 pm.');
});

// --- Rule 9 : « new » until the end of the day --------------------------------------------------------------------

test(`${SPEC} rule 9: a tile is new from its opening until the end of that Paris day, and only that day`, () => {
  const opensAt = paris('2099-07-06', '16:00');
  assert.equal(newUntil(opensAt, paris('2099-07-06', '15:59')), null, 'still locked');
  assert.equal(newUntil(opensAt, paris('2099-07-06', '16:00')).toISOString(), paris('2099-07-07', '00:00').toISOString());
  assert.equal(newUntil(opensAt, paris('2099-07-06', '23:30')).toISOString(), paris('2099-07-07', '00:00').toISOString(), 'a first visit on the evening still sees it');
  assert.equal(newUntil(opensAt, paris('2099-07-07', '08:00')), null, 'the next day it is an ordinary tile');
});

// --- Rules 6-9, 9a on the real routes -------------------------------------------------------------------------------

function withApi(name, fn) {
  test(name, async () => {
    registry.reset();
    registry.configure({ isActive: () => true, allows: () => true });
    registry.ensure('gate-access');
    const db = freshDb();
    const home = fakeHome();
    const keys = { start: null };
    const ctx = await startApi(db, { readGateUrl: () => null, readGateStart: () => keys.start, homeData: () => home });
    try {
      enable(ctx.api, db, 1);
      require('../models/lodgingsModel')(db).save(1, { enabled: true, modules: STORED });
      await ctx.call('PUT', '/api/guest-app/lodgings/1/home', { blocks: GRANJA_BLOCKS });
      home.state.readings = readingsAt(ctx.clock.now);
      home.state.lastPollAt = new Date(ctx.clock.now.getTime() - 60 * 1000).toISOString();
      await fn({ db, keys, home, ...ctx });
    } finally {
      await ctx.close();
      registry.reset();
    }
  });
}

const meOf = async ({ call }) => (await call('GET', '/public/v1/guest/me')).body.data;
const tileOf = (me, key) => me.tiles.find((t) => t.key === key);
const link = ({ call, db }) => call('POST', '/public/v1/guest/sessions', { stayToken: latestStayToken(db) });

withApi(`${SPEC} rules 6-9a: a pre-arrival /me locks Portail until its key starts and Domotique until noon, with the toast; the arrival-day sentence is gone`, async (ctx) => {
  addStay(ctx.db, { checkInTime: '18:00' });
  ctx.db.prepare('UPDATE properties SET defaultCheckIn = ? WHERE id = 1').run('18:00');
  ctx.keys.start = paris('2099-07-06', '15:00').toISOString();
  ctx.clock.now = paris('2099-07-06', '09:00');
  await link(ctx);
  const me = await meOf(ctx);
  assert.equal(me.mode, 'preArrival');
  assert.equal(me.openingLine, undefined);
  const gate = tileOf(me, 'gate');
  assert.equal(gate.locked, true);
  assert.equal(gate.lockedMessage, "Encore un peu de patience : disponible aujourd'hui dès 15 h.");
  assert.equal(gate.opensAt, paris('2099-07-06', '15:00').toISOString());
  assert.equal(gate.url, undefined);
  assert.equal(gate.state, undefined);
  const domotique = tileOf(me, 'home');
  assert.equal(domotique.locked, true);
  assert.equal(domotique.lockedMessage, "Encore un peu de patience : disponible aujourd'hui dès 12 h.");
  assert.equal((await ctx.call('GET', '/public/v1/guest/home')).status, 404, 'a locked module has no endpoint');
});

withApi(`${SPEC} rules 9, 9a: from noon Domotique is open and new while the rest is still pre-arrival; its page answers`, async (ctx) => {
  addStay(ctx.db, { checkInTime: '18:00' });
  ctx.db.prepare('UPDATE properties SET defaultCheckIn = ? WHERE id = 1').run('18:00');
  ctx.clock.now = paris('2099-07-06', '09:00');
  await link(ctx);
  ctx.clock.now = paris('2099-07-06', '13:00');
  const me = await meOf(ctx);
  assert.equal(me.mode, 'preArrival');
  const domotique = tileOf(me, 'home');
  assert.equal(domotique.locked, undefined);
  assert.equal(domotique.newUntil, paris('2099-07-07', '00:00').toISOString());
  assert.equal(tileOf(me, 'gate').locked, true);
  assert.equal((await ctx.call('GET', '/public/v1/guest/home')).status, 200);
});

withApi(`${SPEC} rule 9a: a same-day departure of the lodging holds Domotique until its window closes`, async (ctx) => {
  addStay(ctx.db, { checkInTime: '18:00' });
  ctx.db.prepare('UPDATE properties SET defaultCheckIn = ? WHERE id = 1').run('18:00');
  addStay(ctx.db, {
    startDate: '2099-07-02', endDate: '2099-07-06', checkInTime: '16:00', checkOutTime: '15:00', reservationNumber: 'R-99-002',
  });
  const arriving = ctx.db.prepare("SELECT id FROM reservations WHERE reservationNumber = 'R-99-001'").get().id;
  ctx.clock.now = paris('2099-07-06', '09:00');
  const token = stayToken(ctx.db, arriving);
  await ctx.call('POST', '/public/v1/guest/sessions', { stayToken: token });
  ctx.clock.now = paris('2099-07-06', '13:00');
  const tile = tileOf(await meOf(ctx), 'home');
  assert.equal(tile.locked, true);
  assert.equal(tile.opensAt, paris('2099-07-06', '17:00').toISOString());
  assert.equal(tile.lockedMessage, "Encore un peu de patience : disponible aujourd'hui dès 17 h.");
});

withApi(`${SPEC} rule 9: during the stay the Portail opened on arrival day is new that day only`, async (ctx) => {
  addStay(ctx.db);
  ctx.clock.now = paris('2099-07-06', '13:00');
  await link(ctx);
  const arrival = await meOf(ctx);
  assert.equal(arrival.mode, 'stay');
  assert.equal(tileOf(arrival, 'gate').newUntil, paris('2099-07-07', '00:00').toISOString());
  assert.equal(tileOf(arrival, 'gate').locked, undefined);
  ctx.clock.now = paris('2099-07-07', '10:00');
  assert.equal(tileOf(await meOf(ctx), 'gate').newUntil, undefined, 'the next day it is an ordinary tile');
});

// --- Rule 13 : the charging glyph ---------------------------------------------------------------------------------

const ESTATE = { lat: 45.16369, lng: 4.63184 };
const stationOf = (energies) => ({
  id: 1, ...places.validatePlace({ category: 'carburant', nameFr: 'Station du bourg', commune: 'Satillieu', position: '45.1502, 4.6151', driveMinutes: 5, energies }).place, verifiedOn: '2099-07-01',
});
const glyphOf = (energies) => places.guestPayload([stationOf(energies)], { estate: ESTATE, now: paris('2099-07-07', '10:00') }).places[0].glyph;

test(`${SPEC} rule 13: every station offering charging carries the charging glyph, fuel-only keeps the pump`, () => {
  assert.equal(glyphOf(['recharge']), 'charging');
  assert.equal(glyphOf(['gazole', 'recharge']), 'charging', 'a station selling fuel and charging');
  assert.equal(glyphOf(['essence', 'gazole', 'recharge']), 'charging');
  assert.equal(glyphOf(['essence']), undefined);
  assert.equal(glyphOf(['essence', 'gazole']), undefined);
});

// --- Rule 14 : the suggestion's photo -----------------------------------------------------------------------------

const ACTIVITY = (photos) => ({
  id: 'fete-du-village', name: 'Fête du village', category: 'fête', type: 'event', startsOn: '2099-07-07', endsOn: '2099-07-07', driveMinutes: 6, ...(photos === undefined ? {} : { photos }),
});
const suggestionOf = (activity, soliomapUrl = 'https://map.example.test/app/') => pickSuggestion([activity], {
  mode: 'stay', stay: { startDate: '2099-07-06', endDate: '2099-07-09' }, now: paris('2099-07-06', '10:00'), soliomapUrl,
});

test(`${SPEC} rule 14: the card carries the first photo of the activity, absolute on Soliomap's address`, () => {
  const card = suggestionOf(ACTIVITY(['/photos/fete-1.jpg', '/photos/fete-2.jpg']));
  assert.equal(card.imageUrl, 'https://map.example.test/photos/fete-1.jpg');
});

test(`${SPEC} rule 14: a Soliomap address over http gives no photo, as the guest CSP admits https only`, () => {
  assert.equal(suggestionOf(ACTIVITY(['/photos/fete-1.jpg']), 'http://map.example.test/').imageUrl ?? null, null);
});

test(`${SPEC} rule 14: without a usable photo the card has no image (the drawn ground stays)`, () => {
  assert.equal('imageUrl' in suggestionOf(ACTIVITY()), false);
  assert.equal('imageUrl' in suggestionOf(ACTIVITY([])), false);
  assert.equal('imageUrl' in suggestionOf(ACTIVITY(['https://elsewhere.test/x.jpg'])), false, 'only a path Soliomap serves itself');
  assert.equal('imageUrl' in suggestionOf(ACTIVITY(['//elsewhere.test/photos/x.jpg'])), false);
  assert.equal('imageUrl' in suggestionOf(ACTIVITY([42])), false);
});

test(`${SPEC} rule 14: the CSP admits the Soliomap origin for images only while an address is set`, () => {
  assert.equal(soliomapImageOrigin({ soliomapUrl: 'https://map.example.test/app/' }), 'https://map.example.test');
  assert.equal(soliomapImageOrigin({ soliomapUrl: '' }), null);
  assert.equal(soliomapImageOrigin({ soliomapUrl: 'http://map.example.test' }), null);
  const img = (csp) => csp.split('; ').find((d) => d.startsWith('img-src'));
  assert.match(img(guestCsp({ imageOrigin: 'https://map.example.test' })), /img-src 'self' data: blob: https:\/\/tile\.openstreetmap\.org https:\/\/map\.example\.test$/);
  assert.doesNotMatch(img(guestCsp()), /map\.example/);
});

// --- Rule 15 : the wording ------------------------------------------------------------------------------------------

test(`${SPEC} rule 15: the arrival-time question asks for an estimate, in both languages`, () => {
  const title = (lang) => arrivalTime.cardView({ answered: false, startDate: '2099-07-06', lang }).title;
  assert.equal(title('fr'), 'À quelle heure pensez-vous arriver ?');
  assert.equal(title('en'), 'What time do you expect to arrive?');
});
