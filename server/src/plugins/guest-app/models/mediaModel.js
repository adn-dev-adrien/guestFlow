/**
 * `guest_media` — the photos of the booklet, the lodgings and the shop (specs/guest-app/guest-app.md §5). A row's `path`
 * is the largest WebP under the uploads root (`guest-app/<name>.webp`), served at `/uploads/<path>`; the 800
 * and 400 px copies sit beside it (`<name>-800.webp`, `<name>-400.webp`).
 *
 * A factory: the plugin builds it on `ctx.db`, tests on an in-memory database.
 */

const WIDTHS = Object.freeze([1600, 800, 400]);

/** `guest-app/abc.webp` → `{ 1600: …abc.webp, 800: …abc-800.webp, 400: …abc-400.webp }`. */
function variantPaths(path) {
  const base = String(path).replace(/\.webp$/, '');
  return Object.fromEntries(WIDTHS.map((width, index) => [width, index === 0 ? `${base}.webp` : `${base}-${width}.webp`]));
}

const toMedia = (row) => ({
  id: row.id,
  path: row.path,
  width: row.width,
  height: row.height,
  altFr: row.altFr || '',
  altEn: row.altEn || '',
  kind: row.kind,
  posterMediaId: row.posterMediaId || null,
  createdAt: row.createdAt,
});

/** What a page or a block shows of a photo: its URLs by width, its size and its alt text in the language. */
function mediaView(media, lang) {
  const urls = Object.fromEntries(Object.entries(variantPaths(media.path)).map(([width, path]) => [width, `/uploads/${path}`]));
  return {
    url: urls[WIDTHS[0]],
    sizes: urls,
    width: media.width,
    height: media.height,
    alt: (lang === 'en' && media.altEn) || media.altFr || '',
  };
}

function createMediaModel(db) {
  const get = (id) => {
    const row = Number.isInteger(Number(id)) ? db.prepare('SELECT * FROM guest_media WHERE id = ?').get(Number(id)) : null;
    return row ? toMedia(row) : null;
  };

  function create({
    path, width = null, height = null, altFr = '', altEn = '', kind = 'image', posterMediaId = null, at,
  }) {
    const id = db.prepare('INSERT INTO guest_media (path, width, height, altFr, altEn, kind, posterMediaId, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(path, width, height, altFr || null, altEn || null, kind, posterMediaId, at.toISOString()).lastInsertRowid;
    return get(id);
  }

  const list = () => db.prepare('SELECT * FROM guest_media ORDER BY id DESC').all().map(toMedia);

  function updateAlt(id, { altFr, altEn }) {
    const media = get(id);
    if (!media) return null;
    db.prepare('UPDATE guest_media SET altFr = ?, altEn = ? WHERE id = ?')
      .run(altFr !== undefined ? (altFr || null) : (media.altFr || null), altEn !== undefined ? (altEn || null) : (media.altEn || null), media.id);
    return get(media.id);
  }

  /** The ids that name no media of this kind. */
  const missing = (ids, kind = 'image') => ids.filter((id) => (get(id) || {}).kind !== kind);

  /** `mediaOf(id, lang)` (photos) and `mediaOf.video(id, lang)` for the blocks' resolution: every media read once. */
  function viewer() {
    const all = new Map(db.prepare('SELECT * FROM guest_media').all().map((row) => [row.id, toMedia(row)]));
    const of = (id, kind) => {
      const media = all.get(Number(id));
      return media && media.kind === kind ? media : null;
    };
    const mediaOf = (id, lang) => {
      const media = of(id, 'image');
      return media ? mediaView(media, lang) : null;
    };
    mediaOf.video = (id, lang) => {
      const media = of(id, 'video');
      return media ? { url: `/uploads/${media.path}`, poster: mediaOf(media.posterMediaId, lang) } : null;
    };
    return mediaOf;
  }

  /** A media as the Studio lists it: a photo's URLs by width, a video's file and poster. */
  function adminView(media) {
    const common = {
      id: media.id, kind: media.kind, altFr: media.altFr, altEn: media.altEn, createdAt: media.createdAt,
    };
    if (media.kind !== 'video') return { ...common, ...mediaView(media, 'fr') };
    const poster = media.posterMediaId ? get(media.posterMediaId) : null;
    return { ...common, url: `/uploads/${media.path}`, posterMediaId: media.posterMediaId, poster: poster ? mediaView(poster, 'fr') : null };
  }

  return { adminView, create, get, list, missing, updateAlt, viewer };
}

module.exports = createMediaModel;
module.exports.WIDTHS = WIDTHS;
module.exports.mediaView = mediaView;
module.exports.variantPaths = variantPaths;
