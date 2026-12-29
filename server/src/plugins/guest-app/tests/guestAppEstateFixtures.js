// Shared fixtures of the estate map's suites (specs/guest-app/guest-app-estate-map.md §7). Not a test file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const ADMIN = '/api/guest-app';
const ESTATE = Object.freeze({ lat: 45.16369, lng: 4.63184 });

/** A card body the rules accept, near the estate. */
const card = (over = {}) => ({
  title: { fr: 'Les brebis', en: 'The sheep' },
  teaser: { fr: 'Elles paissent au pré.' },
  lat: ESTATE.lat,
  lng: ESTATE.lng,
  blocks: [{ type: 'text', data: { html: { fr: '<p>Leur histoire.</p>' } } }],
  ...over,
});

const addPhoto = (db) => Number(db.prepare("INSERT INTO guest_media (path, width, height, createdAt) VALUES ('guest-app/p.webp', 800, 600, '2099-01-01T00:00:00Z')").run().lastInsertRowid);
const addVideo = (db, posterMediaId = null) => Number(db.prepare("INSERT INTO guest_media (path, kind, posterMediaId, createdAt) VALUES ('guest-app/v.mp4', 'video', ?, '2099-01-01T00:00:00Z')")
  .run(posterMediaId).lastInsertRowid);

const box = (type, ...children) => {
  const body = Buffer.concat(children);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const text = (value) => Buffer.from(value, 'latin1');

/** The smallest MP4 the codec reader reads: one video track whose sample description is `codec`. */
const mp4 = (codec = 'avc1') => Buffer.concat([
  box('ftyp', text('isom')),
  box('mdat', Buffer.alloc(32)),
  box('moov', box('trak', box('mdia',
    box('hdlr', Buffer.alloc(8), text('vide'), Buffer.alloc(12)),
    box('minf', box('stbl', box('stsd', Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box(codec, Buffer.alloc(8)))))))),
]);

const png = () => sharp({ create: { width: 20, height: 10, channels: 3, background: '#335533' } }).png().toBuffer();

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gf-estate-'));

/** `{ status, body, bytes }` of a multipart POST. */
async function postFile(ctx, url, { bytes, name, type, fields = {} }) {
  const form = new FormData();
  Object.entries(fields).forEach(([key, value]) => form.append(key, String(value)));
  form.append('file', new Blob([bytes], { type }), name);
  const res = await fetch(`${ctx.base}${url}`, { method: 'POST', body: form });
  return { status: res.status, body: await res.json() };
}

module.exports = {
  ADMIN, ESTATE, addPhoto, addVideo, card, mp4, png, postFile, tempDir,
};
