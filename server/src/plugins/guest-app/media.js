/**
 * A photo uploaded from the studio (specs/guest-app/guest-app.md §5, rule 48): read by sharp — the declared type is a
 * hint, the decoded format decides — turned the right way up, and written as three WebP widths (1600, 800,
 * 400 px, never enlarged) under `<uploads>/guest-app/`. The mobile width is the one the offline booklet caches
 * (rule 21).
 *
 * A video (specs/guest-app/guest-app-estate-map.md rule 25) is never decoded nor held in memory: its MP4/MOV boxes are read from the
 * file to check the codec, and the file is moved into place.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { WIDTHS, variantPaths } = require('./models/mediaModel');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ACCEPTED_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
const ACCEPTED_FORMATS = Object.freeze(['jpeg', 'png', 'webp']);
// A decompression bomb is refused before it is decoded: 50 megapixels covers any camera.
const MAX_PIXELS = 50 * 1000 * 1000;
const FOLDER = 'guest-app';
const QUALITY = 80;

const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const VIDEO_TYPES = Object.freeze(['video/mp4', 'video/quicktime']);
const H264 = Object.freeze(['avc1', 'avc3']);
const VIDEO_REFUSAL = 'Cette vidéo n’est pas en H.264 (MP4 ou MOV). Exportez-la en H.264, ou demandez à Claude de la convertir.';
const MAX_BOXES = 5000;

class MediaError extends Error {}

/** The boxes of `[start, end)` in an MP4/MOV file: `{ type, from, to }`, headers only. */
function boxesOf(fd, start, end, budget) {
  const boxes = [];
  const header = Buffer.alloc(16);
  let at = start;
  while (at + 8 <= end) {
    budget.left -= 1;
    if (budget.left < 0 || fs.readSync(fd, header, 0, 16, at) < 8) break;
    let size = header.readUInt32BE(0);
    let headerSize = 8;
    if (size === 1) { size = Number(header.readBigUInt64BE(8)); headerSize = 16; }
    else if (size === 0) size = end - at;
    if (size < headerSize || at + size > end) break;
    boxes.push({ type: header.toString('latin1', 4, 8), from: at + headerSize, to: at + size });
    at += size;
  }
  return boxes;
}

/** The sample-description codes of the file's video tracks (`avc1`, `hvc1`…); empty when the file is no readable MP4/MOV. */
function videoCodecsOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const budget = { left: MAX_BOXES };
    const inside = (box, type) => (box ? boxesOf(fd, box.from, box.to, budget).filter((b) => b.type === type) : []);
    const read = (at, length) => {
      const bytes = Buffer.alloc(length);
      fs.readSync(fd, bytes, 0, length, at);
      return bytes.toString('latin1');
    };
    const whole = { from: 0, to: fs.fstatSync(fd).size };
    return inside(whole, 'moov').flatMap((moov) => inside(moov, 'trak')).flatMap((trak) => {
      const [mdia] = inside(trak, 'mdia');
      const [handler] = inside(mdia, 'hdlr');
      // `hdlr`: version/flags, pre_defined, handler_type.
      if (!handler || read(handler.from + 8, 4) !== 'vide') return [];
      const [stsd] = inside(inside(inside(mdia, 'minf')[0], 'stbl')[0], 'stsd');
      // `stsd`: version/flags, entry_count, then the first entry's size and format.
      return [stsd ? read(stsd.from + 12, 4) : ''];
    });
  } finally {
    fs.closeSync(fd);
  }
}

/** A video already on disk at `file`: checked, then moved into the folder. → `{ path }`. The caller removes `file` on a refusal. */
function storeVideo(file, uploadsDir) {
  const codecs = videoCodecsOf(file);
  if (!codecs.length || !codecs.every((codec) => H264.includes(codec))) throw new MediaError(VIDEO_REFUSAL);
  const name = `${FOLDER}/${crypto.randomBytes(12).toString('hex')}.mp4`;
  fs.mkdirSync(path.join(uploadsDir, FOLDER), { recursive: true });
  fs.renameSync(file, path.join(uploadsDir, name));
  return { path: name };
}

/** The folder a video upload is written into before it is judged. */
function uploadFolder(uploadsDir) {
  const folder = path.join(uploadsDir, FOLDER);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

/** Removes the uploads a stopped server left half received. */
function removeStaleUploads(uploadsDir, before) {
  const folder = path.join(uploadsDir, FOLDER);
  if (!fs.existsSync(folder)) return;
  fs.readdirSync(folder).filter((name) => /^tmp-[0-9a-f]+\.upload$/.test(name)).forEach((name) => {
    const file = path.join(folder, name);
    if (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs < before) fs.rmSync(file, { force: true });
  });
}

/** Removes a stored media's files (an import that fails after writing some). */
function removeFiles(uploadsDir, name) {
  const files = name.endsWith('.webp') ? Object.values(variantPaths(name)) : [name];
  files.forEach((file) => fs.rmSync(path.join(uploadsDir, file), { force: true }));
}

/** → { path, width, height } of the largest copy. Throws MediaError for a file that is not a usable photo. */
async function storeImage(buffer, uploadsDir) {
  let metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw new MediaError('Ce fichier n’est pas une image lisible.');
  }
  if (!ACCEPTED_FORMATS.includes(metadata.format)) throw new MediaError('Formats acceptés : JPG, PNG, WEBP.');
  const name = `${FOLDER}/${crypto.randomBytes(12).toString('hex')}.webp`;
  const paths = variantPaths(name);
  fs.mkdirSync(path.join(uploadsDir, FOLDER), { recursive: true });
  const written = [];
  try {
    let largest = null;
    for (const width of WIDTHS) {
      const target = path.join(uploadsDir, paths[width]);
      // eslint-disable-next-line no-await-in-loop
      const info = await sharp(buffer, { limitInputPixels: MAX_PIXELS })
        .rotate()
        .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: QUALITY })
        .toFile(target);
      written.push(target);
      if (!largest) largest = info;
    }
    return { path: name, width: largest.width, height: largest.height };
  } catch {
    written.forEach((file) => fs.rmSync(file, { force: true }));
    throw new MediaError('Ce fichier n’est pas une image lisible.');
  }
}

/** Rule 59 — « Effacer aussi ses données »: every photo the plugin wrote, its folder under the uploads included. */
function eraseAll(uploadsDir) {
  if (!uploadsDir) return;
  fs.rmSync(path.join(uploadsDir, FOLDER), { recursive: true, force: true });
}

module.exports = {
  ACCEPTED_TYPES, MAX_UPLOAD_BYTES, MAX_VIDEO_BYTES, MediaError, VIDEO_REFUSAL, VIDEO_TYPES, eraseAll, removeFiles, removeStaleUploads, storeImage, storeVideo, uploadFolder,
};
