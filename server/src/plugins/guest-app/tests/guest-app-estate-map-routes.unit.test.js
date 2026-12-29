// specs/guest-app/guest-app-estate-map.md §4.3 — the Studio's operations and what each guest reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  addStay, enable, latestStayToken, livePlugins, paris,
} = require('./guestAppFixtures');
const {
  ADMIN, ESTATE, addPhoto, addVideo, card,
} = require('./guestAppEstateFixtures');
const { startStudio } = require('./studioFixtures');
const { startBath, BOOKING_ID, RESOURCE_ID } = require('./bathSessionFixtures');
const createSessionLinksModel = require('../models/sessionLinksModel');
const createEstateCardsModel = require('../models/estateCardsModel');
const { validateCard } = require('../estateCards');

const PUBLIC = '/public/v1/guest';

const studio = async (run, api = {}) => {
  const teardown = livePlugins();
  const ctx = await startStudio({ bath: false, api });
  const cardOp = (name, body) => ctx.op('establishment', 'main', 'estateMap', name, body);
  try {
    await run({ ...ctx, cardOp });
  } finally {
    await ctx.close();
    teardown();
  }
};

test('rules 17, 18, 23: the Studio creates a draft, refuses it online until it has a cover and a position, orders and removes', () => studio(async ({
  cardOp, db, screen, fieldOf,
}) => {
  const first = await cardOp('create', { card: card({ lat: null, lng: null }) });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const { id } = first.body.card;
  const refused = await cardOp('publish', { id, published: true });
  assert.deepEqual([refused.status, Object.keys(refused.body.errors)], [422, ['estateMap.coverMediaId', 'estateMap.position']]);

  const photo = addPhoto(db);
  assert.equal((await cardOp('update', { id, card: card({ coverMediaId: photo, lat: null, lng: null }) })).status, 200);
  assert.equal((await cardOp('move', { id, lat: 45.164, lng: 4.632 })).status, 200);
  assert.equal((await cardOp('publish', { id, published: true })).body.card.published, true);
  const emptied = await cardOp('update', { id, card: card({ lat: null, lng: null }) });
  assert.equal(emptied.status, 422, 'an online card stays readable');

  const second = (await cardOp('create', { card: card({ lat: null, lng: null }) })).body;
  assert.deepEqual(second.value.cards.map((c) => c.id), [second.card.id, id], '« À placer » first');
  const ordered = await cardOp('order', { ids: [second.card.id, id] });
  assert.equal(ordered.status, 200);
  assert.equal((await cardOp('order', { ids: [id] })).status, 422);

  const field = fieldOf((await screen('establishment', 'main', 'domaine')).body, 'estateMap');
  assert.deepEqual(field.props.models.map((m) => [m.label, m.blocks.map((b) => b.type)]), [
    ['Animaux', ['text', 'portraits', 'callout']], ['Histoire d’un lieu', ['text', 'timeline', 'beforeAfter']], ['À découvrir', ['text', 'gallery']], ['Page blanche', []],
  ]);
  assert.equal((await cardOp('remove', { id })).body.value.cards.length, 1);
  assert.equal((await cardOp('remove', { id })).status, 404);
}));

test('a photo slot refuses a video, a video slot a photo', () => studio(async ({ cardOp, db }) => {
  const photo = addPhoto(db);
  const video = addVideo(db, photo);
  const wrong = await cardOp('create', { card: card({ coverMediaId: video, blocks: [{ type: 'video', data: { mediaId: photo } }] }) });
  assert.deepEqual([wrong.status, Object.keys(wrong.body.errors)], [422, ['estateMap.coverMediaId', 'estateMap.blocks[0]']]);
  const right = await cardOp('preview', { card: card({ blocks: [{ type: 'video', data: { mediaId: video, caption: { fr: 'La tonte' } } }] }) });
  assert.equal(right.status, 200, JSON.stringify(right.body));
  const [block] = right.body.card.blocks;
  assert.deepEqual([block.type, block.url, block.poster.url, block.caption], ['video', '/uploads/guest-app/v.mp4', '/uploads/guest-app/p.webp', 'La tonte']);
}));

/** Two online cards, the first one kept for the arrival. */
function publish(db) {
  const model = createEstateCardsModel(db);
  const now = new Date();
  [card({ fromArrival: true }), card({ title: { fr: 'Les abeilles' } })].forEach((input) => {
    const { id } = model.insert(validateCard(input, { estate: ESTATE }).card, { now });
    model.setPublished(id, true, { now });
  });
}

const locks = async (ctx) => {
  const out = await ctx.call('GET', `${PUBLIC}/estate`);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  return out.body.data.cards.map((c) => c.locked);
};

test('rules 12a-12c: a stay opens the kept card on its arrival day; a visitor reads it; a demo follows its fictitious stay', () => studio(async ({
  call, clock, db, api,
}) => {
  const code = enable(api, db);
  assert.equal((await call('GET', `${PUBLIC}/estate?lodgingCode=${code}`)).status, 404, 'no online card, no module');
  publish(db);
  addStay(db);
  clock.now = paris('2099-07-05', '23:59');
  await call('POST', `${PUBLIC}/sessions`, { stayToken: latestStayToken(db) });
  const eve = (await call('GET', `${PUBLIC}/estate`)).body.data;
  assert.deepEqual(eve.cards.map((c) => [c.locked, 'blocks' in c, 'teaser' in c]), [[true, false, false], [false, true, true]]);
  assert.equal(eve.cards[0].opensAt, '2099-07-06T00:00:00+02:00');
  clock.now = paris('2099-07-06', '00:00');
  await call('POST', `${PUBLIC}/sessions`, { stayToken: latestStayToken(db) });
  assert.deepEqual(await locks({ call }), [false, false]);

  const visitor = await call('GET', `${PUBLIC}/estate?lodgingCode=${code}`, null, { cookie: null });
  assert.deepEqual(visitor.body.data.cards.map((c) => c.locked), [false, false]);

  const link = (await call('POST', `${ADMIN}/studio/demo-link/regenerate`, {})).body;
  const token = link.url.split('/').pop();
  await call('POST', `${PUBLIC}/sessions/demo`, { demoToken: token }, { cookie: null });
  await call('POST', `${PUBLIC}/sessions/demo/switch`, { propertyId: 1, moment: 'preArrival' });
  assert.deepEqual(await locks({ call }), [true, false]);
}, { guestHost: 'sejour.example.test' }));

test('rule 12a: « Mon bain » opens the kept card on the day of the session', async () => {
  const teardown = livePlugins();
  const ctx = await startBath({ at: ['2099-07-06', '23:59'] });
  try {
    publish(ctx.db);
    const { token } = createSessionLinksModel(ctx.db).ensure(BOOKING_ID, ctx.clock.now);
    const open = () => ctx.call('POST', `${PUBLIC}/sessions`, { sessionToken: token });
    assert.equal((await open()).status, 200, `bath ${RESOURCE_ID}`);
    assert.deepEqual(await locks(ctx), [true, false]);
    ctx.clock.now = paris('2099-07-07', '00:00');
    await open();
    assert.deepEqual(await locks(ctx), [false, false]);
  } finally {
    await ctx.close();
    teardown();
  }
});
