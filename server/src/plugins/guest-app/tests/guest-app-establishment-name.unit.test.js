// specs/guest-app/guest-app.md rule 120 (loop December 3, genericity-2 and guest-stay-4) — the guest app names the establishment the server knows
// (the Studio's name, else the company's), never a fixed one; the install card promises only the modules some lodging shows; the lodging's hero is
// read at the size of the screen.
const test = require('node:test');
const assert = require('node:assert/strict');

const { addStay, enable, freshDb, latestStayToken, startApi } = require('./guestAppFixtures');
const { webManifest } = require('../webManifest');
const { defaultModules } = require('../modules');

async function withApi(fn, options = {}) {
  const db = freshDb();
  const ctx = await startApi(db, options);
  try { await fn({ db, ...ctx }); } finally { await ctx.close(); }
}

test('rule 120: the install card lists the modules shown, in the guest\'s language, and no establishment', () => {
  assert.equal(webManifest({ appName: 'Riverside Cabins', modules: ['booklet', 'gate', 'shop'], lang: 'fr' }).description, 'Le portail, la boutique et le livret de votre séjour.');
  const en = webManifest({ appName: 'Riverside Cabins', modules: ['booklet'], lang: 'en' });
  assert.deepEqual([en.description, en.lang], ['The guide of your stay.', 'en']);
  assert.equal(webManifest({ appName: 'X', modules: [] }).description, 'Votre séjour.');
  assert.doesNotMatch(JSON.stringify(webManifest({ appName: 'Riverside Cabins', modules: ['gate', 'shop', 'booklet', 'soliomap', 'places', 'home'] })), /Solio/);
});

test('rule 120: GET /manifest.webmanifest follows the enabled lodgings and the browser\'s language', () => withApi(async ({ base, db, api }) => {
  enable(api, db, 1, { modules: defaultModules().map((m) => ({ ...m, on: m.key === 'booklet' })) });
  const res = await fetch(`${base}/public/v1/guest/manifest.webmanifest`, { headers: { 'accept-language': 'en-GB' } });
  const manifest = await res.json();
  assert.equal(manifest.lang, 'en');
  assert.match(manifest.description, /guide/);
  assert.doesNotMatch(manifest.description, /gate|shop|Soliomap/);
}, { appName: 'Riverside Cabins' }));

test('rule 120: /lodging answers the hero at three widths', () => withApi(async ({ db, api, call }) => {
  db.prepare("INSERT INTO guest_media (id, path, width, height, createdAt) VALUES (7, 'guest-app/hero.webp', 1600, 900, '2099-01-01T00:00:00Z')").run();
  enable(api, db, 1, { heroMediaId: 7 });
  addStay(db);
  await call('POST', '/public/v1/guest/sessions', { stayToken: latestStayToken(db) });
  const { heroUrl, heroSizes } = (await call('GET', '/public/v1/guest/lodging')).body.data;
  assert.equal(heroUrl, '/uploads/guest-app/hero.webp');
  assert.deepEqual(heroSizes, { 400: '/uploads/guest-app/hero-400.webp', 800: '/uploads/guest-app/hero-800.webp', 1600: '/uploads/guest-app/hero.webp' });
}));

test('rule 120: a lodging without a hero sends no heroSizes', () => withApi(async ({ db, api, call }) => {
  enable(api, db, 1);
  addStay(db);
  await call('POST', '/public/v1/guest/sessions', { stayToken: latestStayToken(db) });
  assert.equal((await call('GET', '/public/v1/guest/lodging')).body.data.heroSizes, undefined);
}));
