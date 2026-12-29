// specs/guest-app/guest-app-bath-session-access.md rules 12, 20 (Q3) — the booklet of a bath space: existing pages of the library placed under the space (scope `-resourceId`), ordered, published
// like a lodging's; a lodging's own placements are never reused; the guest of a session reads the published version, and « Infos pratiques » shows only once there is a page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RESOURCE_ID, move, DAY, startBath } = require('./bathSessionFixtures');
const { enable } = require('./guestAppFixtures');

async function withBath(fn) {
  const ctx = await startBath();
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const ADMIN = '/api/guest-app';
const GUEST = '/public/v1/guest';
const NO_COOKIE = { cookie: null };

async function pageInLodging(ctx, slug, title) {
  const created = await ctx.call('POST', `${ADMIN}/studio/lodgings/1/pages`, { slug, title: { fr: title } }, NO_COOKIE);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  return created.body.id;
}

test('rule 12: a library page is placed under the space, listed in its booklet, and the lodging keeps it too', () => withBath(async (ctx) => {
  enable(ctx.api, ctx.db, 1);
  const id = await pageInLodging(ctx, 'venir', 'Comment venir');
  const placed = await ctx.call('POST', `${ADMIN}/studio/pages/${id}/placements`, { resourceId: RESOURCE_ID }, NO_COOKIE);
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  const booklet = await ctx.call('GET', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}/booklet`, null, NO_COOKIE);
  assert.deepEqual(booklet.body.pages.map((p) => [p.id, p.title, p.published]), [[id, { fr: 'Comment venir' }, true]]);
  assert.equal((await ctx.call('GET', `${ADMIN}/studio/lodgings/1/booklet`, null, NO_COOKIE)).body.pages.length, 1);
  assert.equal((await ctx.call('POST', `${ADMIN}/studio/pages/${id}/placements`, { resourceId: RESOURCE_ID }, NO_COOKIE)).status, 409, 'once only');
  assert.equal((await ctx.call('GET', `${ADMIN}/studio/bath-spaces/999/booklet`, null, NO_COOKIE)).status, 404);
}));

test('rule 12: the guest of a session reads the published pages of the space — never a lodging’s own — and the module shows once a page is published', () => withBath(async (ctx) => {
  enable(ctx.api, ctx.db, 1);
  const own = await pageInLodging(ctx, 'wifi-logement', 'Le logement');
  const shared = await pageInLodging(ctx, 'douche', 'Vestiaire et douche');
  await ctx.call('POST', `${ADMIN}/studio/pages/${shared}/placements`, { resourceId: RESOURCE_ID }, NO_COOKIE);
  await ctx.open();
  assert.equal((await ctx.call('GET', `${GUEST}/booklet`)).status, 404, 'nothing is published yet: no « Infos pratiques »');
  assert.equal((await ctx.call('POST', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}/publish`, null, NO_COOKIE)).status, 200);
  const list = await ctx.call('GET', `${GUEST}/booklet`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.data.pages.map((p) => p.slug), ['douche']);
  assert.equal((await ctx.call('GET', `${GUEST}/booklet/pages/wifi-logement`)).status, 404, 'a lodging’s page is not the space’s');
  assert.equal((await ctx.call('GET', `${GUEST}/booklet/pages/douche`)).body.data.slug, 'douche');
  assert.ok(own > 0);
  move(ctx, DAY, '23:30');
  await ctx.open();
  assert.equal((await ctx.call('GET', `${GUEST}/booklet`)).status, 200, 'the booklet stays readable once the session is over');
}));

test('rule 12: order and visibility are the space’s own, and a page is taken out of the space alone', () => withBath(async (ctx) => {
  enable(ctx.api, ctx.db, 1);
  const a = await pageInLodging(ctx, 'a', 'Page A');
  const b = await pageInLodging(ctx, 'b', 'Page B');
  await ctx.call('POST', `${ADMIN}/studio/pages/${a}/placements`, { resourceId: RESOURCE_ID }, NO_COOKIE);
  await ctx.call('POST', `${ADMIN}/studio/pages/${b}/placements`, { resourceId: RESOURCE_ID }, NO_COOKIE);
  const saved = await ctx.call('PUT', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}/booklet`, { pages: [{ pageId: b, sortOrder: 0, published: true }, { pageId: a, sortOrder: 1, published: false }] }, NO_COOKIE);
  assert.deepEqual(saved.body.pages.map((p) => [p.id, p.published]), [[b, true], [a, false]]);
  await ctx.call('POST', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}/publish`, null, NO_COOKIE);
  await ctx.open();
  assert.deepEqual((await ctx.call('GET', `${GUEST}/booklet`)).body.data.pages.map((p) => p.slug), ['b']);
  assert.equal((await ctx.call('DELETE', `${ADMIN}/studio/pages/${a}/bath-placements/${RESOURCE_ID}`, null, NO_COOKIE)).status, 200);
  assert.equal((await ctx.call('GET', `${ADMIN}/studio/lodgings/1/booklet`, null, NO_COOKIE)).body.pages.some((p) => p.id === a), true, 'the lodging keeps its page');
}));

test('rule 20: the Studio lists the spaces and saves one — switch, modules, addresses — judged at the boundary', () => withBath(async (ctx) => {
  if (!ctx.db.prepare('PRAGMA table_info(resources)').all().some((c) => c.name === 'sellableExternally')) ctx.db.exec('ALTER TABLE resources ADD COLUMN sellableExternally INTEGER DEFAULT 0');
  ctx.db.prepare('UPDATE resources SET sellableExternally = 1 WHERE id = ?').run(RESOURCE_ID);
  const list = await ctx.call('GET', `${ADMIN}/bath-spaces`, null, NO_COOKIE);
  assert.deepEqual(list.body.spaces.map((s) => [s.resourceId, s.name, s.enabled, s.modules.map((m) => m.key)]), [[RESOURCE_ID, 'Bain nordique', true, ['session', 'gate', 'shop', 'comeToEstate', 'booklet', 'estate', 'orders', 'contacts']]]);
  const modules = list.body.spaces[0].modules.map(({ key, on }, order) => ({ key, on: key === 'gate' ? false : on, order }));
  const saved = await ctx.call('PUT', `${ADMIN}/bath-spaces/${RESOURCE_ID}`, { modules, giftUrl: 'https://site.example.test/bons', bookUrl: '' }, NO_COOKIE);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual([saved.body.space.giftUrl, saved.body.space.modules.find((m) => m.key === 'gate').on], ['https://site.example.test/bons', false]);
  const refused = [
    [{ modules: modules.map((m) => (m.key === 'session' ? { ...m, on: false } : m)) }, 'Ma séance est toujours affichée.'],
    [{ giftUrl: 'http://not-https.example' }, 'L’adresse doit commencer par https://.'],
    [{ enabled: 'yes' }, 'Préciser si l’espace est dans l’application.'],
    [{ price: 1 }, 'Champ inconnu.'],
    [{ contacts: [{ name: 'Accueil' }] }, 'Champ inconnu.'],
  ];
  for (const [body, message] of refused) {
    const out = await ctx.call('PUT', `${ADMIN}/bath-spaces/${RESOURCE_ID}`, body, NO_COOKIE);
    assert.deepEqual([out.status, out.body.error], [400, message]);
  }
  assert.equal((await ctx.call('PUT', `${ADMIN}/bath-spaces/999`, { enabled: true }, NO_COOKIE)).status, 404);
}));
