// specs/guest-app/guest-app-bath-session-access.md rules 6, 7, 9, 10, 11 — the session window (three hours before the start, two after the end, on the session's own hours), its three phases,
// a moved or extended session, the modules each phase shows, the « Ma séance » card (state, countdown) and the thank-you screen with its two actions.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveVisit } = require('../visitResolver');
const { countdownLabel } = require('../controllers/bathSessionController');
const { paris } = require('./guestAppFixtures');
const {
  DAY, RESOURCE_ID, move, newBooking, startBath,
} = require('./bathSessionFixtures');

async function withBath(fn, options) {
  const ctx = await startBath(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

test('rule 6: the window opens 3 h before the start and closes 2 h after the end, on the session’s own hours', () => {
  const booking = newBooking();
  assert.equal(resolveVisit(booking, paris(DAY, '15:59')).mode, 'before');
  assert.equal(resolveVisit(booking, paris(DAY, '16:00')).mode, 'session');
  assert.equal(resolveVisit(booking, paris(DAY, '22:59')).mode, 'session');
  assert.equal(resolveVisit(booking, paris(DAY, '23:00')).mode, 'ended');
  const moved = newBooking({ start: '10:00', end: '12:00' });
  assert.equal(resolveVisit(moved, paris(DAY, '09:00')).mode, 'session', 'a moved session moves the window');
  const extended = newBooking({ end: '22:00' });
  assert.equal(resolveVisit(extended, paris(DAY, '23:30')).mode, 'session', 'an extended session extends it');
  assert.equal(resolveVisit(newBooking({ start: 'x', end: 'y' }), paris(DAY, '10:00')), null);
});

test('rule 7: before → session → ended; a session of a phase ends with it and the app exchanges its stored link again', () => withBath(async (ctx) => {
  const opened = await ctx.open();
  assert.equal(opened.body.data.mode, 'before');
  assert.equal(opened.body.data.opensAt, paris(DAY, '16:00').toISOString());
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 200);
  move(ctx, DAY, '16:05');
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 401, 'the « before » session ended when the window opened');
  const reopened = await ctx.open();
  assert.equal(reopened.body.data.mode, 'session');
  const again = await ctx.open();
  assert.equal(again.body.data.mode, 'session');
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM guest_sessions').get().n, 2, 'the same device, the same phase: its session goes on');
  move(ctx, DAY, '23:10');
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 401);
  assert.equal((await ctx.open()).body.data.mode, 'ended');
  assert.equal((await ctx.call('GET', '/public/v1/guest/me')).status, 200);
}));

test('rule 9: the modules of each phase — no gate before, only the booklet once ended, never wifi or the bath’s own slots', () => withBath(async (ctx) => {
  const gate = require('../../sdk/registry');
  gate.reset();
  gate.configure({ isActive: () => true, allows: () => true });
  gate.ensure('gate-access');
  ctx.db.prepare("INSERT INTO guest_booklet_pages (id, slug, titleFr) VALUES (1, 'venir', 'Venir')").run();
  ctx.db.prepare('INSERT INTO guest_booklet_placements (pageId, propertyId, sortOrder, published) VALUES (1, ?, 0, 1)').run(-RESOURCE_ID);
  ctx.db.prepare("INSERT INTO guest_booklet_versions (propertyId, publishedAt, snapshotJson) VALUES (?, '2099-01-01T00:00:00Z', ?)").run(-RESOURCE_ID, JSON.stringify({ pages: [{ pageId: 1, slug: 'venir', title: { fr: 'Venir' }, blocks: [] }] }));
  const keys = async () => (await ctx.call('GET', '/public/v1/guest/me')).body.data.tiles.map((t) => t.key);
  await ctx.open();
  assert.deepEqual(await keys(), ['shop', 'booklet'], 'before: the shop and the booklet, no gate');
  move(ctx, DAY, '17:00');
  await ctx.open();
  assert.deepEqual(await keys(), ['gate', 'shop', 'booklet']);
  move(ctx, DAY, '23:30');
  await ctx.open();
  assert.deepEqual(await keys(), ['booklet']);
  const lodging = await ctx.call('GET', '/public/v1/guest/lodging');
  assert.deepEqual(lodging.body.data.modules.map((m) => m.key), ['session', 'booklet']);
  assert.equal((await ctx.call('GET', '/public/v1/guest/shop')).status, 404, 'the shop is gone once the window is over');
  gate.reset();
}));

test('rule 10: « Ma séance » — the state is read from the booking, the countdown is the server’s', () => withBath(async (ctx) => {
  await ctx.open();
  const card = async () => (await ctx.call('GET', '/public/v1/guest/me/session')).body.data;
  const upcoming = await card();
  assert.deepEqual([upcoming.state, upcoming.stateLabel, upcoming.resourceName, upcoming.people, upcoming.timeLabel], ['upcoming', 'À venir', 'Bain nordique', 2, '19 h–21 h']);
  assert.deepEqual([upcoming.countdown.seconds, upcoming.countdown.label], [4 * 3600, 'Dans 4 h']);
  ctx.state.booking = { ...ctx.state.booking, ignitionDoneAt: '2099-07-07T16:30:00Z' };
  assert.equal((await card()).state, 'heating');
  move(ctx, DAY, '19:05');
  await ctx.open();
  assert.deepEqual([(await card()).state, (await card()).stateLabel, (await card()).countdown], ['ready', 'Prêt', undefined]);
  ctx.state.booking = { ...ctx.state.booking, arrivedAt: '2099-07-07T17:05:00Z' };
  assert.equal((await card()).state, 'running');
  move(ctx, DAY, '21:30');
  assert.equal((await card()).state, 'over');
  assert.equal(countdownLabel(8100, 'fr'), 'Dans 2 h 15');
  assert.equal(countdownLabel(8100, 'en'), 'In 2 h 15');
}));

test('rule 10: the itinerary shows on the session day until the start, when the estate has a destination', () => withBath(async (ctx) => {
  await ctx.open();
  assert.equal((await ctx.call('GET', '/public/v1/guest/me/session')).body.data.itinerary, undefined, 'no destination set: no itinerary');
  ctx.settings.set('arrivalName', 'Domaine Solio');
  ctx.settings.set('arrivalPosition', '42.0,9.0');
  const before = (await ctx.call('GET', '/public/v1/guest/me/session')).body.data;
  assert.equal(before.itinerary.detail, 'Domaine Solio');
  move(ctx, DAY, '19:10');
  await ctx.open();
  assert.equal((await ctx.call('GET', '/public/v1/guest/me/session')).body.data.itinerary, undefined, 'never once the session has started');
}));

test('rule 11: ended — the thank-you screen with « Offrir un bon cadeau » and « Réserver une autre séance »; an action with no address is left out', () => withBath(async (ctx) => {
  ctx.spaces.save(RESOURCE_ID, { giftUrl: 'https://site.example.test/bons-cadeaux', bookUrl: '' }, new Date());
  move(ctx, DAY, '23:30');
  await ctx.open();
  const me = (await ctx.call('GET', '/public/v1/guest/me')).body.data;
  assert.equal(me.mode, 'ended');
  assert.match(me.ended.thanks, /^Merci pour votre passage au Domaine Solio\. Revenez quand vous voulez, nous serons ravis de vous retrouver\.$/);
  assert.deepEqual(me.ended.actions, [{ key: 'gift', label: 'Offrir un bon cadeau', url: 'https://site.example.test/bons-cadeaux' }]);
  ctx.spaces.save(RESOURCE_ID, { bookUrl: 'https://site.example.test/bain-nordique' }, new Date());
  const both = (await ctx.call('GET', '/public/v1/guest/me')).body.data.ended.actions.map((a) => a.label);
  assert.deepEqual(both, ['Offrir un bon cadeau', 'Réserver une autre séance']);
}));
