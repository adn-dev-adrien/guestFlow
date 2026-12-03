// specs/guest-app/guest-app-come-to-estate.md rules 2-6, 8, 11 — the « Venir au domaine » card: when it shows (every bound, DST, the SAS re-stamped, a tick
// without a SAS), the settings it needs, the demo and the visitor, through the pure rules and the real `/me`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');
const { startApi } = require('./guestAppFixtures');
const {
  cardShows, cardView, destinationOf, storedUtcMs,
} = require('../comeToEstate');

const { db, openArrival, wallClockToDate, addDaysToIsoDate } = fx;
const URL = '/public/v1/guest';
const SETTINGS = { arrivalName: 'Domaine Solio, Satillieu', arrivalPosition: '45.1615892, 4.6299588', arrivalGooglePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' };
const getterOf = (values) => (key) => (key in values ? values[key] : null);
const settingsOf = (values) => ({ get: getterOf(values), set: () => {} });
const paris = (day, time) => wallClockToDate(day, time);
const START = '2026-12-12'; // date-literal-ok: the instant is injected

test('rule 2: the card shows from J-2 00:00 Paris, not a minute before', () => {
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-09', '23:59') }), false); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-10', '00:00') }), true); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-12', '18:00') }), true); // date-literal-ok: the instant is injected
});

test('rule 2: J-2 follows the Paris calendar across the clock change (2026-03-29: 02:00 → 03:00)', () => { // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: '2026-03-31', at: paris('2026-03-28', '23:59') }), false); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: '2026-03-31', at: paris('2026-03-29', '00:00') }), true); // date-literal-ok: the instant is injected
});

test('rule 5: never validated, the card goes the day after the arrival at 12:00', () => {
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-13', '11:59') }), true); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-13', '12:00') }), false); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-14', '08:00') }), false); // date-literal-ok: the instant is injected
});

test('rule 3: it goes 2 h after the SAS stamp (UTC text), a real duration: exactly T+2h is hidden', () => {
  const sasDoneAt = '2026-12-12 15:00:00'; // date-literal-ok: the instant is injected
  const stamp = Date.parse('2026-12-12T15:00:00Z'); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at: new Date(stamp + 2 * 3600000 - 1000), arrivalSasDoneAt: sasDoneAt }), true);
  assert.equal(cardShows({ startDate: START, at: new Date(stamp + 2 * 3600000), arrivalSasDoneAt: sasDoneAt }), false);
  assert.equal(storedUtcMs(sasDoneAt), stamp, 'the stamp has no zone: it is read as UTC, not as the server’s local time');
});

test('rule 3: the 2 h are a duration, DST-safe: a SAS at 00:30 UTC the night clocks go forward ends at 02:30 UTC', () => {
  const sasDoneAt = '2026-03-29 00:30:00'; // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: '2026-03-28', at: new Date('2026-03-29T02:29:59Z'), arrivalSasDoneAt: sasDoneAt }), true); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: '2026-03-28', at: new Date('2026-03-29T02:30:00Z'), arrivalSasDoneAt: sasDoneAt }), false); // date-literal-ok: the instant is injected
});

test('rule 5: a SAS re-opened later (re-stamped) never brings the card back past the day-after 12:00 bound', () => {
  const at = paris('2026-12-13', '12:30'); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at, arrivalSasDoneAt: '2026-12-13 11:00:00' }), false); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-13', '12:15'), arrivalSasDoneAt: '2026-12-13 10:30:00' }), false, 'SAS + 2 h is not over, the day-after bound is'); // date-literal-ok: the instant is injected
});

test('rule 4: check-in ticked without a SAS stamp: the card goes at once; with both marks the SAS rules', () => {
  const at = paris('2026-12-12', '10:00'); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: START, at, checkInDone: true }), false);
  assert.equal(cardShows({ startDate: START, at, checkInDone: true, arrivalSasDoneAt: '2026-12-12 08:30:00' }), true); // date-literal-ok: the instant is injected
});

test('a malformed SAS stamp or a missing date hides the card instead of showing it forever', () => {
  assert.equal(cardShows({ startDate: START, at: paris('2026-12-12', '10:00'), arrivalSasDoneAt: 'garbage' }), false); // date-literal-ok: the instant is injected
  assert.equal(cardShows({ startDate: null, at: paris('2026-12-12', '10:00') }), false); // date-literal-ok: the instant is injected
});

test('rule 8: no name or no position, no destination; the place id is optional and kept only when well formed', () => {
  assert.equal(destinationOf(getterOf({})), null);
  assert.equal(destinationOf(getterOf({ arrivalName: 'Domaine Solio, Satillieu' })), null);
  assert.equal(destinationOf(getterOf({ arrivalPosition: '45.1, 4.6' })), null);
  assert.equal(destinationOf(getterOf({ arrivalName: 'X', arrivalPosition: '45.1, 4.6', arrivalGooglePlaceId: 'bad id' })).placeId, '');
  assert.deepEqual(destinationOf(getterOf(SETTINGS)), {
    name: 'Domaine Solio, Satillieu', lat: 45.1615892, lng: 4.6299588, placeId: 'ChIJQ54WMBRt9UcR9apn9d21DnM',
  });
});

test('rule 9: the words come in French and English, the name is the detail', () => {
  const destination = destinationOf(getterOf(SETTINGS));
  assert.deepEqual([cardView(destination, 'fr').eyebrow, cardView(destination, 'fr').title, cardView(destination, 'fr').action], ['Itinéraire', 'Venir au domaine', 'Ouvrir l’itinéraire']);
  assert.deepEqual([cardView(destination, 'en').eyebrow, cardView(destination, 'en').title, cardView(destination, 'en').action], ['Directions', 'Getting to the estate', 'Open directions']);
  assert.equal(cardView(destination, 'fr').detail, 'Domaine Solio, Satillieu');
  assert.equal(cardView(destination, 'xx').title, 'Venir au domaine');
});

async function open(daysAhead, { settings = SETTINGS, at = null } = {}) {
  const probe = addDaysToIsoDate(fx.todayIso(), daysAhead);
  return openArrival({
    daysAhead, now: at || wallClockToDate(addDaysToIsoDate(probe, -2), '09:00'), settingsStore: () => settingsOf(settings),
  });
}

test('rules 2, 6, 10: /me carries the card with the real links from J-2 while the arrival-time card is also there', async () => {
  const ctx = await open(3);
  try {
    const me = await ctx.call('GET', `${URL}/me`);
    assert.equal(me.status, 200, JSON.stringify(me.body));
    const card = me.body.data.comeToEstate;
    assert.equal(card.title, 'Venir au domaine');
    assert.equal(card.links.google, 'https://www.google.com/maps/dir/?api=1&destination=Domaine%20Solio%2C%20Satillieu&destination_place_id=ChIJQ54WMBRt9UcR9apn9d21DnM&travelmode=driving');
    assert.equal(card.links.appleApp, 'maps://?daddr=45.1615892,4.6299588&dirflg=d');
    assert.ok(me.body.data.arrivalTime, 'the arrival-time card keeps its own place');
  } finally { await ctx.close(); }
});

test('rule 8: settings missing, no card and no field', async () => {
  const ctx = await open(3, { settings: {} });
  try {
    const me = await ctx.call('GET', `${URL}/me`);
    assert.equal('comeToEstate' in me.body.data, false);
  } finally { await ctx.close(); }
});

test('rule 2: before J-2 the card is absent (the J-3 morning of a stay opened in the pre-arrival)', async () => {
  const probe = addDaysToIsoDate(fx.todayIso(), 4);
  const ctx = await open(4, { at: wallClockToDate(addDaysToIsoDate(probe, -3), '09:00') });
  try {
    const me = await ctx.call('GET', `${URL}/me`);
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal('comeToEstate' in me.body.data, false);
  } finally { await ctx.close(); }
});

test('rules 3-4: the SAS stamp ends the card 2 h later, in the same session', async () => {
  const ctx = await open(1, { at: null });
  try {
    const start = ctx.startDate;
    ctx.clock.now = new Date(Date.parse(`${start}T10:00:00Z`));
    const stamp = new Date(ctx.clock.now.getTime() - 3600000).toISOString().slice(0, 19).replace('T', ' ');
    db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(stamp, ctx.stayId);
    const within = await ctx.call('GET', `${URL}/me`);
    assert.equal(within.status, 200, JSON.stringify(within.body));
    assert.ok(within.body.data.comeToEstate, '1 h after the SAS: still there');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 3600000);
    const gone = await ctx.call('GET', `${URL}/me`);
    assert.equal('comeToEstate' in gone.body.data, false, 'exactly 2 h after the SAS: gone');
  } finally { await ctx.close(); }
});

test('rule 5: a SAS re-opened the same day never brings the card back: its first validation counts', async () => {
  const ctx = await open(1);
  try {
    const start = ctx.startDate;
    ctx.clock.now = new Date(Date.parse(`${start}T10:00:00Z`));
    db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(`${start} 09:30:00`, ctx.stayId);
    assert.ok((await ctx.call('GET', `${URL}/me`)).body.data.comeToEstate, 'no history: the stamp alone counts');
    db.prepare("INSERT INTO reservation_history (reservationId, eventType, createdAt) VALUES (?, 'sas_arrival', ?)").run(ctx.stayId, `${start} 07:00:00`);
    assert.equal('comeToEstate' in (await ctx.call('GET', `${URL}/me`)).body.data, false);
  } finally { await ctx.close(); }
});

test('rule 4: ticked without a SAS, the card is gone at once', async () => {
  const ctx = await open(1);
  try {
    assert.ok((await ctx.call('GET', `${URL}/me`)).body.data.comeToEstate);
    db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(ctx.stayId);
    assert.equal('comeToEstate' in (await ctx.call('GET', `${URL}/me`)).body.data, false);
  } finally { await ctx.close(); }
});

test('rule 11: a demo session in its before-arrival moment shows the real route and writes nothing', async () => {
  const ctx = await startApi(db, { settingsStore: () => settingsOf(SETTINGS), guestHost: 'sejour.example.test' });
  const teardown = fx.livePlugins(ctx.api, { card: fx.fakeProvider() });
  try {
    createLodgingsModel(db).save(9701, { enabled: true });
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    await ctx.call('POST', `${URL}/sessions/demo`, { demoToken: link.token });
    const before = db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n;
    const pre = await ctx.call('POST', `${URL}/sessions/demo/switch`, { propertyId: 9701, moment: 'preArrival' });
    assert.equal(pre.status, 200, JSON.stringify(pre.body));
    const me = await ctx.call('GET', `${URL}/me`);
    assert.equal(me.body.data.comeToEstate.links.google.includes('destination_place_id=ChIJQ54WMBRt9UcR9apn9d21DnM'), true);
    await ctx.call('POST', `${URL}/sessions/demo/switch`, { propertyId: 9701, moment: 'stay' });
    assert.equal('comeToEstate' in (await ctx.call('GET', `${URL}/me`)).body.data, false, 'the stay moment is past the arrival');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n, before);
  } finally { await ctx.close(); teardown(); }
});
