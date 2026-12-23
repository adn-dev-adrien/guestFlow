// specs/guest-app/guest-app-studio-subject-interface.md rule 27 and §7 « Regression guard » — « Guest payloads pinned »: what a guest reads
// (`/me`, `/lodging`, `/booklet` and one of its pages, `/places`, and for a bath session `/me/session`) is recorded here, as it was
// BEFORE the Studio refactor, in JSON files next to this test (`__snapshots__/`). The refactor moves where the values are stored and
// how the Studio edits them; it must not change one byte a guest receives — so the files must stay identical.
//
// Four guests, all built through the plugin's real routes on an in-memory database and a clock the test sets (2099-07-07 12:00, Paris):
//   - `stay`      a lodging stay, with wifi, a contact, a sold item, a published booklet, a place and a home photo;
//   - `bath`      a « Mon bain » session (the bath's space with its home photo, a contact, both addresses, a published booklet);
//   - `demo-lodging`  the demo link, switched to a lodging at each of its three moments;
//   - `demo-bath`     the demo link, switched to the bath's space at each of its three moments.
//
// What is normalized — nothing else, so any other difference is a real change of the payload:
//   - a stay's share link ends with a random token (`/s/<token>`): the token is replaced by `<TOKEN>`;
//   - a demo session's demo link and share link do the same through their own token (`/d/<token>`, `/s/<token>`).
// Everything else (ids, dates, labels, the wifi join QR) comes from the fixed clock and the fixed rows and is stable.
//
// One deliberate exception (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 19, 2026-12-09): a contact carries the `telUrl`, `whatsappUrl` and `mailto` links
// the server now builds — the snapshots were recorded again for that, and only that.
// Second exception (rule 22, loop December 2, 2026-12-09): `/lodging.contacts` of a stay session carries the shared list whatever the tile's switch (the demo lodging's contacts module is off).
// Third exception (specs/guest-app/guest-app-early-late-booking.md rule 4, 2026-12-23): the home's hours card carries `startDate` (the key of its device-local cross), recorded again for that, and only that.
//
// To record again, on purpose and after reading the diff: `UPDATE_PAYLOAD_SNAPSHOTS=1 node --test --require ./src/tests/setup/isolateDefaultDb.js <this file>`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  addOption, addStay, enable, freshDb, openStay, paris, sell, setEstate, startApi,
} = require('./guestAppFixtures');
const { RESOURCE_ID, startBath } = require('./bathSessionFixtures');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');

const GUEST = '/public/v1/guest';
const ADMIN = '/api/guest-app';
const STUDIO = `${ADMIN}/studio`;
const NO_COOKIE = { cookie: null };
const SNAPSHOTS = path.join(__dirname, '__snapshots__');
const RECORD = process.env.UPDATE_PAYLOAD_SNAPSHOTS === '1';

const normalize = (value) => JSON.parse(JSON.stringify(value).replace(/\/(s|d)\/[A-Za-z0-9_-]{16,}/g, '/$1/<TOKEN>'));

/** Compares the payloads with their file, byte for byte; a missing file is a failure, never silently written. */
function pin(name, payloads) {
  const file = path.join(SNAPSHOTS, `${name}.json`);
  const text = `${JSON.stringify(normalize(payloads), null, 2)}\n`;
  if (RECORD) {
    fs.mkdirSync(SNAPSHOTS, { recursive: true });
    fs.writeFileSync(file, text);
    return;
  }
  assert.ok(fs.existsSync(file), `${name}: no recorded payload (UPDATE_PAYLOAD_SNAPSHOTS=1 records it)`);
  assert.equal(text, fs.readFileSync(file, 'utf8'), `${name}: a guest payload changed — the Studio refactor must not change what guests read (rule 27)`);
}

/** A GET of the guest API → `{ status, body }`, as the guest receives it. */
async function read(call, url) {
  const res = await call('GET', `${GUEST}${url}`);
  return { status: res.status, body: res.body };
}

async function created(call, url, body) {
  const res = await call('POST', url, body, NO_COOKIE);
  assert.equal(res.status, 200, `${url}: ${JSON.stringify(res.body)}`);
  return res.body;
}

const fr = (text) => ({ fr: text });
const text = (frText, enText) => ({ type: 'text', data: { html: { fr: `<p>${frText}</p>`, en: `<p>${enText}</p>` } } });

/** A photo row, the way the media upload leaves it (the files themselves are not read by any payload). */
function addMedia(db, name) {
  return Number(db.prepare("INSERT INTO guest_media (path, width, height, altFr, altEn, createdAt) VALUES (?, 1600, 1067, ?, ?, '2099-01-01T00:00:00.000Z')")
    .run(`guest-app/${name}.webp`, `Photo ${name}`, `Photo ${name} (en)`).lastInsertRowid);
}

/** Two booklet pages — a text with its English, and the wifi + contact facts — created for a lodging, then published. */
async function bookletOf(call, scope, db) {
  const image = addMedia(db, 'cover');
  const welcome = await created(call, `${STUDIO}/lodgings/${scope}/pages`, { slug: 'bienvenue-studio', title: { fr: 'Bienvenue au domaine', en: 'Welcome to the estate' }, coverMediaId: image });
  await created(call, `${STUDIO}/pages/${welcome.id}/blocks`, text('Le calme après 22 h.', 'Quiet after 10 pm.'));
  await created(call, `${STUDIO}/pages/${welcome.id}/blocks`, { type: 'callout', data: { tone: 'info', title: { fr: 'Parking', en: 'Parking' }, text: { fr: 'Garez-vous devant la grange.', en: 'Park in front of the barn.' } } });
  const facts = await created(call, `${STUDIO}/lodgings/${scope}/pages`, { slug: 'wifi-et-urgences', title: fr('Wifi et urgences') });
  await created(call, `${STUDIO}/pages/${facts.id}/blocks`, { type: 'wifi', data: {} });
  await created(call, `${STUDIO}/pages/${facts.id}/blocks`, { type: 'contact', data: { source: 'lodging' } });
  return { welcome: welcome.id, facts: facts.id, image };
}

const GUEST_READS = ['/me', '/lodging', '/booklet', '/booklet/pages/bienvenue-studio', '/booklet/pages/wifi-et-urgences', '/places'];

async function readAll(call, urls = GUEST_READS) {
  const out = {};
  for (const url of urls) {
    // eslint-disable-next-line no-await-in-loop
    out[url] = await read(call, url);
  }
  return out;
}

test('a lodging stay: /me, /lodging, /booklet, its pages and /places are what they were before the Studio refactor', async () => {
  const db = freshDb();
  const ctx = await startApi(db, { guestHost: 'sejour.example.test' });
  try {
    const hero = addMedia(db, 'hero');
    setEstate(db, { contacts: [{ name: 'Dr Martin', role: 'Médecin', phone: '06 12 34 56 78' }, { name: 'Voisin', phone: '0475000000' }] });
    enable(ctx.api, db, 1, {
      heroMediaId: hero,
      wifi: { available: true, network: 'Reseau Solio', password: 'chevre-blanche', note: 'Dans la pièce principale' },
    });
    enable(ctx.api, db, 2);
    const modules = (await ctx.call('GET', `${ADMIN}/lodgings/1`, null, NO_COOKIE)).body.modules
      .map(({ key, on }, order) => ({ key, on: key === 'contacts' ? true : on, order }));
    await ctx.call('PUT', `${ADMIN}/lodgings/1`, { modules }, NO_COOKIE);
    addOption(db, { id: 10, title: 'Tisane du soir', price: 4, lodgings: [1] });
    sell(db, 'option', 10, { shortDescriptionFr: 'Verveine du jardin', shortDescriptionEn: 'Garden verbena', maxQuantity: 4 });
    await created(ctx.call, `${ADMIN}/places`, {
      category: 'boulangerie', nameFr: 'Boulangerie du village', commune: 'Satillieu', position: '45.1502, 4.6151', driveMinutes: 8, published: true,
    });
    await bookletOf(ctx.call, 1, db);
    assert.equal((await ctx.call('POST', `${STUDIO}/lodgings/1/publish`, null, NO_COOKIE)).status, 200);

    const stay = addStay(db);
    assert.equal((await openStay(ctx.call, db, stay)).status, 200);
    const payloads = await readAll(ctx.call);
    for (const [url, { status }] of Object.entries(payloads)) assert.equal(status, 200, `${url} must answer for the pinned stay`);
    pin('stay', payloads);
  } finally {
    await ctx.close();
  }
});

test('a « Mon bain » session: /me, /lodging, /me/session, /booklet and its pages are what they were before the Studio refactor', async () => {
  const ctx = await startBath();
  try {
    enable(ctx.api, ctx.db, 1);
    setEstate(ctx.db, { contacts: [{ name: 'Accueil du bain', role: 'Équipe', phone: '04 75 00 00 00' }] });
    const hero = addMedia(ctx.db, 'bath-hero');
    ctx.spaces.save(RESOURCE_ID, {
      heroMediaId: hero,
      giftUrl: 'https://example.test/bons-cadeaux',
      bookUrl: 'https://example.test/reserver',
      modules: [
        { key: 'session', on: true, order: 0 }, { key: 'contacts', on: true, order: 1 }, { key: 'gate', on: true, order: 2 },
        { key: 'shop', on: true, order: 3 }, { key: 'booklet', on: true, order: 4 }, { key: 'orders', on: true, order: 5 },
      ],
    }, new Date('2099-01-01T00:00:00Z'));
    const { welcome, facts } = await bookletOf(ctx.call, 1, ctx.db);
    for (const pageId of [welcome, facts]) await created(ctx.call, `${STUDIO}/pages/${pageId}/placements`, { resourceId: RESOURCE_ID });
    assert.equal((await ctx.call('POST', `${STUDIO}/bath-spaces/${RESOURCE_ID}/publish`, null, NO_COOKIE)).status, 200);

    assert.equal((await ctx.open()).status, 200);
    const urls = ['/me', '/lodging', '/me/session', '/booklet', '/booklet/pages/bienvenue-studio'];
    const payloads = await readAll(ctx.call, urls);
    for (const [url, { status }] of Object.entries(payloads)) assert.equal(status, 200, `${url} must answer for the pinned session`);
    pin('bath', payloads);
  } finally {
    await ctx.close();
  }
});

/** The demo link opened on a lodging, then each of its three moments read. */
test('the demo on a lodging, at its three moments: /me, /lodging and /booklet are what they were before the Studio refactor', async () => {
  const db = freshDb();
  const ctx = await startApi(db, { guestHost: 'sejour.example.test' });
  try {
    setEstate(db, { contacts: [{ name: 'Dr Martin', phone: '0612345678' }] });
    enable(ctx.api, db, 1, { wifi: { available: true, network: 'Reseau Solio', password: 'chevre-blanche' } });
    enable(ctx.api, db, 2);
    await bookletOf(ctx.call, 1, db);
    assert.equal((await ctx.call('POST', `${STUDIO}/lodgings/1/publish`, null, NO_COOKIE)).status, 200);
    const link = createDemoLinkModel(db).ensure(ctx.clock.now);
    assert.equal((await ctx.call('POST', `${GUEST}/sessions/demo`, { demoToken: link.token })).status, 200);

    const payloads = {};
    for (const moment of ['preArrival', 'stay', 'ended']) {
      const switched = await ctx.call('POST', `${GUEST}/sessions/demo/switch`, { propertyId: 1, moment });
      assert.equal(switched.status, 200, JSON.stringify(switched.body));
      payloads[moment] = await readAll(ctx.call, ['/me', '/lodging', '/booklet']);
    }
    pin('demo-lodging', payloads);
  } finally {
    await ctx.close();
  }
});

test('the demo on the bath, at its three moments: /me, /lodging, /me/session and /booklet are what they were before the Studio refactor', async () => {
  const ctx = await startBath();
  try {
    createLodgingsModel(ctx.db).save(1, { enabled: true });
    setEstate(ctx.db, { contacts: [{ name: 'Accueil du bain', phone: '04 75 00 00 00' }] });
    ctx.spaces.save(RESOURCE_ID, { giftUrl: 'https://example.test/bons-cadeaux', bookUrl: 'https://example.test/reserver' }, new Date('2099-01-01T00:00:00Z'));
    const { welcome } = await bookletOf(ctx.call, 1, ctx.db);
    await created(ctx.call, `${STUDIO}/pages/${welcome}/placements`, { resourceId: RESOURCE_ID });
    assert.equal((await ctx.call('POST', `${STUDIO}/bath-spaces/${RESOURCE_ID}/publish`, null, NO_COOKIE)).status, 200);
    const link = createDemoLinkModel(ctx.db).ensure(ctx.clock.now);
    assert.equal((await ctx.call('POST', `${GUEST}/sessions/demo`, { demoToken: link.token })).status, 200);

    const payloads = {};
    for (const moment of ['preArrival', 'stay', 'ended']) {
      const switched = await ctx.call('POST', `${GUEST}/sessions/demo/switch`, { resourceId: RESOURCE_ID, moment });
      assert.equal(switched.status, 200, JSON.stringify(switched.body));
      payloads[moment] = await readAll(ctx.call, ['/me', '/lodging', '/me/session', '/booklet']);
    }
    pin('demo-bath', payloads);
  } finally {
    await ctx.close();
  }
});
