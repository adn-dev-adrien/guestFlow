// specs/guest-app/guest-app-estate-map.md rules 25, 28-31 — videos written to disk once their codec is judged, and the card recipes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { unzipSync, zipSync, strToU8 } = require('fflate');
const { freshDb, startApi } = require('./guestAppFixtures');
const { STUDIO, startStudio } = require('./studioFixtures');
const {
  ADMIN, mp4, png, postFile, tempDir,
} = require('./guestAppEstateFixtures');

const withApi = async (run) => {
  const uploadsDir = tempDir();
  const db = freshDb();
  const ctx = await startApi(db, { uploadsDir });
  const files = () => (fs.existsSync(path.join(uploadsDir, 'guest-app')) ? fs.readdirSync(path.join(uploadsDir, 'guest-app')) : []);
  try {
    await run({
      ...ctx, db, uploadsDir, files,
    });
  } finally {
    await ctx.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }
};

const video = (bytes) => ({ bytes, name: 'film.mov', type: 'video/quicktime' });
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('rule 25: an H.264 video is kept, another codec is refused with the way out and leaves nothing behind', async () => {
  const uploadsDir = tempDir();
  const ctx = await startStudio({ bath: false, api: { uploadsDir } });
  const upload = (bytes) => postFile(ctx, `${STUDIO}/subjects/establishment/main/fields/estateMap/ops/uploadVideo`, video(bytes));
  const files = () => fs.readdirSync(path.join(uploadsDir, 'guest-app'));
  try {
    for (const bytes of [mp4('hvc1'), mp4('hev1'), Buffer.from('not a film at all')]) {
      const refused = await upload(bytes);
      assert.equal(refused.status, 400, JSON.stringify(refused.body));
      assert.match(refused.body.message, /H\.264/);
      assert.deepEqual(files(), []);
    }
    const unknown = await postFile(ctx, `${STUDIO}/subjects/establishment/main/fields/nothing/ops/uploadVideo`, video(mp4()));
    assert.equal(unknown.status, 404);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    assert.deepEqual(files(), [], 'a file sent to an unknown field goes with its request');
    const kept = await upload(mp4('avc3'));
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.deepEqual([kept.body.media.kind, files().length], ['video', 1]);
    assert.equal((await postFile(ctx, `${ADMIN}/studio/media`, video(mp4()))).status, 400, 'the photo route takes no video');
  } finally {
    await ctx.close();
    fs.rmSync(uploadsDir, { recursive: true, force: true });
  }
});

const recipeZip = async (card, extra = {}) => Buffer.from(zipSync({
  'card.json': strToU8(JSON.stringify({ format: 'estate-map-card', version: 1, card })),
  'images/vanille.png': new Uint8Array(await png()),
  'videos/tonte.mp4': new Uint8Array(mp4()),
  ...extra,
}));
const RECIPE = {
  title: { fr: 'Les brebis' },
  cover: 'images/vanille.png',
  blocks: [
    { type: 'portraits', data: { items: [{ mediaId: 'images/vanille.png', name: 'Vanille' }] } },
    { type: 'video', data: { mediaId: 'videos/tonte.mp4', posterId: 'images/vanille.png' } },
  ],
};
const importZip = (ctx, bytes) => postFile(ctx, `${ADMIN}/estate-cards/import`, { bytes, name: 'fiche.zip', type: 'application/zip' });
const exportZip = async (ctx, id) => Buffer.from(await (await fetch(`${ctx.base}${ADMIN}/estate-cards/${id}/recipe`)).arrayBuffer());
const jsonOf = (zip) => JSON.parse(Buffer.from(unzipSync(zip)['card.json']).toString());

test('rules 28, 30, 31: an import lands as a draft without a position, and its export imports into the same card', () => withApi(async (ctx) => {
  const imported = await importZip(ctx, await recipeZip(RECIPE));
  assert.equal(imported.status, 201, JSON.stringify(imported.body));
  const { card } = imported.body;
  assert.deepEqual([card.published, card.lat, card.blocks[0].data.items[0].mediaId], [false, null, card.coverMediaId]);
  assert.equal(count(ctx.db, 'guest_media'), 2);
  assert.equal(ctx.db.prepare("SELECT posterMediaId FROM guest_media WHERE kind = 'video'").get().posterMediaId, card.coverMediaId);
  assert.ok(ctx.files().every((name) => !name.startsWith('tmp-')), 'no temporary file left');

  const exported = await exportZip(ctx, card.id);
  const again = await importZip(ctx, exported);
  assert.equal(again.status, 201, JSON.stringify(again.body));
  const second = jsonOf(await exportZip(ctx, again.body.card.id)).card;
  const shape = (recipe) => JSON.stringify(recipe).replace(/media-\d+\.\w+/g, 'file');
  assert.equal(shape(second), shape(jsonOf(exported).card));
  assert.equal(count(ctx.db, 'guest_estate_cards'), 2, 'never replaces a card');
}));

test('rule 28: all or nothing, every refusal at its field', () => withApi(async (ctx) => {
  const refused = async (zip, fields) => {
    const out = await importZip(ctx, zip);
    assert.equal(out.status, 422, JSON.stringify(out.body));
    assert.deepEqual(out.body.errors.map((e) => e.field), fields);
    assert.deepEqual([count(ctx.db, 'guest_estate_cards'), count(ctx.db, 'guest_media'), ctx.files().length], [0, 0, 0]);
  };
  await refused(await recipeZip({ ...RECIPE, title: {}, cover: 'images/absent.jpg' }), ['cover', 'title']);
  await refused(await recipeZip(RECIPE, { 'videos/tonte.mp4': new Uint8Array(mp4('hvc1')) }), ['videos/tonte.mp4']);
  await refused(await recipeZip(RECIPE, { 'images/vanille.png': strToU8('not an image') }), ['images/vanille.png']);
  await refused(await recipeZip({ ...RECIPE, coverMediaId: 1, position: '45,4' }), ['coverMediaId', 'position']);
  // One photo refused, then a video whose compressed bytes are damaged.
  const both = Buffer.from(zipSync({
    'card.json': [strToU8(JSON.stringify({ format: 'estate-map-card', version: 1, card: RECIPE })), { level: 0 }],
    'images/vanille.png': [strToU8('not an image'), { level: 0 }],
    'videos/tonte.mp4': [new Uint8Array(4000).map((_, i) => (i * i) % 251), { level: 9 }],
  }));
  const data = both.lastIndexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04])) + 30 + 'videos/tonte.mp4'.length;
  both.fill(0xff, data, data + 40);
  await refused(both, ['images/vanille.png', 'videos/tonte.mp4']);
  await refused(Buffer.from('not a zip'), ['archive']);
  await refused(Buffer.from(zipSync({ '../card.json': strToU8('{}') })), ['archive']);
  await refused(Buffer.from(zipSync({ 'card.json': strToU8(' '.repeat(201 * 1024)) })), ['archive']);
  await refused(await recipeZip({ ...RECIPE, cover: '../../etc/passwd' }), ['cover']);
}));

test('rule 28: a declared size over the cap is refused before anything is extracted', () => withApi(async (ctx) => {
  const zip = await recipeZip(RECIPE);
  // The central directory's uncompressed size of the first entry, forged to 300 MB.
  zip.writeUInt32LE(300 * 1024 * 1024, zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 24);
  const out = await importZip(ctx, zip);
  assert.deepEqual([out.status, out.body.errors[0].message], [422, 'Archive trop lourde : 200 Mo au plus.']);
}));
