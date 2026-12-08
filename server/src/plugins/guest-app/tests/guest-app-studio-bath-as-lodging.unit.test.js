// specs/guest-app/guest-app-studio-bath-as-lodging.md rules 1, 3, 4, 8 and §4.3 — the Studio's first list also holds the bath spaces, after the lodgings, with a lodging's words;
// one space is readable alone; its draft preview is drawn like a lodging's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RESOURCE_ID, startBath } = require('./bathSessionFixtures');
const { enable } = require('./guestAppFixtures');

const ADMIN = '/api/guest-app';
const NO_COOKIE = { cookie: null };

async function withBath(fn) {
  const ctx = await startBath();
  try {
    if (!ctx.db.prepare('PRAGMA table_info(resources)').all().some((c) => c.name === 'sellableExternally')) ctx.db.exec('ALTER TABLE resources ADD COLUMN sellableExternally INTEGER DEFAULT 0');
    ctx.db.prepare('UPDATE resources SET sellableExternally = 1 WHERE id = ?').run(RESOURCE_ID);
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

test('rule 1: the list answers the lodgings unchanged, then the baths in resource order with the fields of a row', () => withBath(async (ctx) => {
  ctx.db.prepare("INSERT INTO resources (id, name, priceType, price, quantity, sellableExternally) VALUES (6, 'Sauna', 'per_hour', 20, 1, 1)").run();
  const body = (await ctx.call('GET', `${ADMIN}/studio/lodgings`, null, NO_COOKIE)).body;
  assert.ok(Array.isArray(body.lodgings) && body.lodgings.length > 0);
  assert.deepEqual(body.baths.map((b) => [b.resourceId, b.name]), [[RESOURCE_ID, 'Bain nordique'], [6, 'Sauna']]);
  assert.deepEqual(Object.keys(body.baths[0]).sort(), ['enabled', 'name', 'resourceId', 'stateLabel']);
}));

test('rule 1: a bath switched off says « Hors application » like a lodging; switched on it says nothing', () => withBath(async (ctx) => {
  ctx.db.prepare("INSERT INTO resources (id, name, priceType, price, quantity, sellableExternally) VALUES (6, 'Sauna', 'per_hour', 20, 1, 1)").run();
  const saved = await ctx.call('PUT', `${ADMIN}/bath-spaces/${RESOURCE_ID}`, { enabled: true }, NO_COOKIE);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { baths } = (await ctx.call('GET', `${ADMIN}/studio/lodgings`, null, NO_COOKIE)).body;
  assert.deepEqual(baths.map((b) => [b.name, b.enabled, b.stateLabel]), [['Bain nordique', true, null], ['Sauna', false, 'Hors application']]);
  const lodging = (await ctx.call('GET', `${ADMIN}/studio/lodgings`, null, NO_COOKIE)).body.lodgings.find((l) => !l.enabled);
  assert.equal(lodging.stateLabel, baths[1].stateLabel, 'the same words as a lodging’s');
}));

test('§4.3: one space reads alone, in the shape of an entry of the list; an unknown resource is a 404', () => withBath(async (ctx) => {
  const one = await ctx.call('GET', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}`, null, NO_COOKIE);
  const list = await ctx.call('GET', `${ADMIN}/bath-spaces`, null, NO_COOKIE);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.deepEqual(one.body.space, list.body.spaces.find((s) => s.resourceId === RESOURCE_ID));
  assert.equal((await ctx.call('GET', `${ADMIN}/studio/bath-spaces/999`, null, NO_COOKIE)).status, 404);
  assert.equal((await ctx.call('GET', `${ADMIN}/studio/bath-spaces/abc`, null, NO_COOKIE)).status, 404);
}));

test('rule 4: the preview of a bath draws its placed page, draft, in the language asked', () => withBath(async (ctx) => {
  enable(ctx.api, ctx.db, 1);
  const created = await ctx.call('POST', `${ADMIN}/studio/lodgings/1/pages`, { slug: 'douche', title: { fr: 'Vestiaire et douche', en: 'Changing room' } }, NO_COOKIE);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal((await ctx.call('POST', `${ADMIN}/studio/pages/${created.body.id}/placements`, { resourceId: RESOURCE_ID }, NO_COOKIE)).status, 200);
  const fr = await ctx.call('GET', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}/preview?lang=fr`, null, NO_COOKIE);
  assert.equal(fr.status, 200, JSON.stringify(fr.body));
  assert.deepEqual(fr.body.pages.map((p) => p.title), ['Vestiaire et douche']);
  const en = await ctx.call('GET', `${ADMIN}/studio/bath-spaces/${RESOURCE_ID}/preview?lang=en`, null, NO_COOKIE);
  assert.deepEqual(en.body.pages.map((p) => p.title), ['Changing room']);
  assert.equal((await ctx.call('GET', `${ADMIN}/studio/bath-spaces/999/preview`, null, NO_COOKIE)).status, 404);
}));

test('rule 8: with no bath sold outside a stay the list has no bath row and the lodgings are untouched', async () => {
  const ctx = await startBath();
  try {
    if (!ctx.db.prepare('PRAGMA table_info(resources)').all().some((c) => c.name === 'sellableExternally')) ctx.db.exec('ALTER TABLE resources ADD COLUMN sellableExternally INTEGER DEFAULT 0');
    const body = (await ctx.call('GET', `${ADMIN}/studio/lodgings`, null, NO_COOKIE)).body;
    assert.deepEqual(body.baths, []);
    assert.ok(body.lodgings.length > 0);
  } finally {
    await ctx.close();
  }
});
