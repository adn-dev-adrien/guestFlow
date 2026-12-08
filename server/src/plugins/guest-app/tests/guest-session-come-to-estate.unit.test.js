// specs/guest-app/guest-app-bath-session-access.md rule 10bis, specs/guest-app/guest-app-come-to-estate.md rule 7bis — « Venir au domaine » on « Mon bain »: the lodgings' card, read on the session. From J-2 00:00 (Paris) until 2 h after the arrival
// SAS was validated (`arrivedAt`, SQLite UTC), or until the session's end when it never was; never in the ended phase; the server decides, `/me` carries `comeToEstate` and the session card no longer
// carries an itinerary.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionCardShows } = require('../comeToEstate');
const { paris } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

async function withBath(fn) {
  const ctx = await startBath();
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const END = paris(DAY, '21:00');
const shows = (at, arrivedAt = null, over = {}) => sessionCardShows({
  date: DAY, sessionEnd: END, at, arrivedAt, ...over,
});

test('rule 10bis: the window opens at J-2 00:00 Paris, not before', () => {
  assert.equal(shows(paris('2099-07-04', '23:59')), false, 'J-3');
  assert.equal(shows(paris('2099-07-05', '00:00')), true, 'J-2 00:00');
  assert.equal(shows(paris(DAY, '10:00')), true, 'the session day, before the start');
});

test('rule 10bis: the window opens at J-2 00:00 Paris across a DST change', () => {
  const end = new Date('2099-03-31T21:00:00+02:00');
  const at = (iso) => sessionCardShows({ date: '2099-03-31', sessionEnd: end, at: new Date(iso) });
  assert.equal(at('2099-03-28T23:59:00+01:00'), false);
  assert.equal(at('2099-03-29T00:00:00+01:00'), true);
});

test('rule 10bis: it ends 2 h after the arrival was validated (UTC), and at the session’s end when it never was', () => {
  const arrived = '2099-07-07 17:05:00';
  assert.equal(shows(paris(DAY, '21:04'), arrived), true, 'arrival + 1 h 59 — past the session’s end, still shown');
  assert.equal(shows(paris(DAY, '21:05'), arrived), false, 'arrival + 2 h');
  assert.equal(shows(paris(DAY, '20:59')), true);
  assert.equal(shows(paris(DAY, '21:00')), false, 'no arrival: gone at the session’s end');
});

test('rule 10bis: /me carries the card from the server — none without a destination, shown before and during the session, gone 2 h after the arrival', () => withBath(async (ctx) => {
  move(ctx, DAY, '16:30');
  await ctx.open();
  const me = async () => (await ctx.call('GET', '/public/v1/guest/me')).body.data;
  assert.equal((await me()).comeToEstate, undefined, 'no destination: no card');
  ctx.settings.set('arrivalName', 'Domaine Solio');
  ctx.settings.set('arrivalPosition', '42.0,9.0');
  const before = await me();
  assert.equal(before.comeToEstate.title, 'Venir au domaine');
  assert.equal(before.comeToEstate.detail, 'Domaine Solio');
  assert.ok(before.comeToEstate.links.google);
  assert.equal(before.session.itinerary, undefined, 'the session card has no itinerary any more');

  ctx.state.booking = { ...ctx.state.booking, arrivedAt: '2099-07-07 15:05:00' };
  move(ctx, DAY, '17:30');
  await ctx.open();
  assert.ok((await me()).comeToEstate, 'arrived early and waiting: still shown');
  move(ctx, DAY, '19:04');
  assert.ok((await me()).comeToEstate, 'arrival + 1 h 59');
  const card = async () => (await ctx.call('GET', '/public/v1/guest/me/session')).body.data;
  assert.equal((await card()).comeToEstate.title, 'Venir au domaine', 'the minute read of « Ma séance » carries it too');
  move(ctx, DAY, '19:05');
  assert.equal((await me()).comeToEstate, undefined, 'arrival + 2 h');
  assert.equal((await card()).comeToEstate, undefined, 'and leaves the minute read, the app left open');
}));

test('rule 10bis: never validated, the card goes at the session’s end; never in the ended phase', () => withBath(async (ctx) => {
  ctx.settings.set('arrivalName', 'Domaine Solio');
  ctx.settings.set('arrivalPosition', '42.0,9.0');
  move(ctx, DAY, '20:30');
  await ctx.open();
  const me = async () => (await ctx.call('GET', '/public/v1/guest/me')).body.data;
  assert.ok((await me()).comeToEstate);
  move(ctx, DAY, '21:30');
  assert.equal((await me()).comeToEstate, undefined, 'session over');
  move(ctx, DAY, '23:30');
  const ended = await ctx.open();
  assert.equal(ended.body.data.mode, 'ended');
  assert.equal((await me()).comeToEstate, undefined, 'ended phase');
}));
