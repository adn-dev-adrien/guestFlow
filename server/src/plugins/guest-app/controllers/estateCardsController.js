/**
 * « Le domaine » — the estate map (specs/guest-app/guest-app-estate-map.md).
 *
 *   GET  /public/v1/guest/estate                       rules 1-2, 12a-12c — the online cards, for a session or the printed code
 *   POST /api/guest-app/estate-cards/import            rules 28-30 — a recipe, always a draft
 *   GET  /api/guest-app/estate-cards/:id/recipe        rule 31
 *   the Studio's operations                            rules 18-24, behind `…/fields/estateMap/ops/:op`
 */

const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const {
  DEFAULT_VIEW, MAX_KM, checkPosition, guestPayload, onlineRefusals, openCard, validateCard,
} = require('../estateCards');
const {
  MAX_RECIPE_BYTES, TOO_HEAVY, createEstateCardRecipe, writeZip,
} = require('../estateCardRecipe');
const { mediaIdsOf, videoIdsOf } = require('../bookletBlocks');
const { uploadFolder } = require('../media');
const { estateOf } = require('../places');
const { languageOf } = require('../language');
const sdk = require('../../sdk');

const publicHttp = sdk.coreModule('publicHttp');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function buildEstateCardsController({
  cards, media, resolver, shownKeysOf, uploadsDir, transaction, estatePosition = () => '', now,
}) {
  const estate = () => estateOf(estatePosition());
  const recipe = createEstateCardRecipe({
    cards, mediaModel: media, uploadsDir, estate, transaction, now,
  });

  /** Rule 1 — what the module's prerequisite reads. */
  const publishedCount = () => cards().countPublished();

  async function guestRead(req, res) {
    const { guest } = req;
    const lang = languageOf(req, guest.stay);
    const follow = await resolver.followable({ lodging: guest.lodging, mode: guest.mode, lang });
    // A page opens only where the booklet does.
    const booklet = shownKeysOf(req).includes('booklet');
    // Rule 12a — a bath session opens its cards on the session's day, a stay on the arrival day; a visitor reads on the spot.
    const arrivalDate = guest.kind === 'session' ? guest.booking.date : (guest.stay && guest.stay.startDate) || null;
    return publicHttp.ok(res, guestPayload(cards().published(), {
      center: estate(),
      arrivalDate,
      now: now(),
      lang,
      mediaOf: media().viewer(),
      canFollow: (target) => (target.kind !== 'page' || booklet) && follow(target),
    }));
  }

  const studioCard = (card, mediaOf) => ({
    id: card.id,
    title: card.title,
    teaser: card.teaser,
    coverMediaId: card.coverMediaId,
    cover: card.coverMediaId ? mediaOf(card.coverMediaId, 'fr') : null,
    lat: card.lat,
    lng: card.lng,
    view: { zoom: card.zoom, bearing: card.bearing, pitch: card.pitch },
    fromArrival: card.fromArrival,
    published: card.published,
    blocks: card.blocks,
  });

  /** Rule 18 — the cards without a position first, then in the guest's order. */
  function view() {
    const mediaOf = media().viewer();
    const all = cards().all();
    return {
      center: estate(),
      maxKm: MAX_KM,
      defaultView: DEFAULT_VIEW,
      cards: [...all.filter((c) => c.lat === null), ...all.filter((c) => c.lat !== null)].map((c) => studioCard(c, mediaOf)),
    };
  }

  const answer = (res, card) => res.json(studioCard(card, media().viewer()));
  const refuse = (res, errors) => res.status(422).json({ error: 'INVALID_CARD', errors });

  const found = (req, res) => {
    const card = /^\d+$/.test(req.params.id) ? cards().get(req.params.id) : null;
    if (!card) res.status(404).json({ error: 'CARD_NOT_FOUND' });
    return card;
  };

  /** Every photo and video the card names exists, as what its slot expects. */
  function missingMedia(card) {
    const errors = [];
    if (card.coverMediaId && media().missing([card.coverMediaId]).length) errors.push({ field: 'coverMediaId', message: 'Une photo est introuvable.' });
    card.blocks.forEach((block, index) => {
      const field = `blocks[${index}]`;
      if (media().missing(mediaIdsOf(block.type, block.data)).length) errors.push({ field, message: 'Une photo est introuvable.' });
      if (media().missing(videoIdsOf(block.type, block.data), 'video').length) errors.push({ field, message: 'Une vidéo est introuvable.' });
    });
    return errors;
  }

  function judged(input) {
    const checked = validateCard(input, { estate: estate() });
    if (checked.errors) return checked;
    const errors = missingMedia(checked.card);
    return errors.length ? { errors } : checked;
  }

  function create(req, res) {
    const checked = judged(req.body);
    if (checked.errors) return refuse(res, checked.errors);
    return answer(res, cards().insert(checked.card, { now: now() }));
  }

  function update(req, res) {
    const current = found(req, res);
    if (!current) return undefined;
    const checked = judged(req.body);
    if (checked.errors) return refuse(res, checked.errors);
    // Rule 23 — an online card stays one a guest can read.
    const lacking = current.published ? onlineRefusals(checked.card) : [];
    if (lacking.length) return refuse(res, lacking);
    return answer(res, cards().update(current.id, checked.card, { now: now() }));
  }

  function move(req, res) {
    const current = found(req, res);
    if (!current) return undefined;
    const position = checkPosition(req.body && req.body.lat, req.body && req.body.lng, estate());
    if (position.error) return refuse(res, [{ field: 'position', message: position.error }]);
    return answer(res, cards().setPosition(current.id, position, { now: now() }));
  }

  function publish(req, res) {
    const current = found(req, res);
    if (!current) return undefined;
    const value = req.body && req.body.published;
    if (typeof value !== 'boolean') return refuse(res, [{ field: 'published', message: 'Préciser si la fiche est en ligne.' }]);
    const lacking = value ? onlineRefusals(current) : [];
    if (lacking.length) return refuse(res, lacking);
    return answer(res, cards().setPublished(current.id, value, { now: now() }));
  }

  function order(req, res) {
    const ids = req.body && req.body.ids;
    const known = cards().all().map((c) => c.id);
    if (!Array.isArray(ids) || ids.length !== known.length || new Set(ids).size !== ids.length || !ids.every((id) => known.includes(id))) {
      return refuse(res, [{ field: 'order', message: 'La liste a changé : rechargez l’écran.' }]);
    }
    cards().setOrder(ids);
    return res.json({ ok: true });
  }

  function remove(req, res) {
    const current = found(req, res);
    if (!current) return undefined;
    cards().remove(current.id);
    return res.json({ ok: true });
  }

  /** Rule 23 — the card being edited as a guest would read it, locked or not; nothing is written. */
  function preview(req, res) {
    const { card: input, lang } = isObject(req.body) ? req.body : {};
    const checked = judged(input);
    if (checked.errors) return refuse(res, checked.errors);
    return res.json(openCard({ ...checked.card, id: 0 }, { lang: lang === 'en' ? 'en' : 'fr', mediaOf: media().viewer(), canFollow: () => true }));
  }

  const archive = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, uploadFolder(uploadsDir())),
      filename: (req, file, cb) => cb(null, `tmp-${crypto.randomBytes(12).toString('hex')}.upload`),
    }),
    limits: { fileSize: MAX_RECIPE_BYTES, files: 1, fields: 0 },
  }).single('file');

  function receiveRecipe(req, res, next) {
    archive(req, res, (error) => {
      if (!error) return next();
      return res.status(422).json({ errors: [{ field: 'archive', message: error.code === 'LIMIT_FILE_SIZE' ? TOO_HEAVY : 'Une seule archive à la fois.' }] });
    });
  }

  async function importRecipe(req, res, next) {
    if (!req.file) return res.status(422).json({ errors: [{ field: 'archive', message: 'Une archive .zip est attendue.' }] });
    try {
      const imported = await recipe.importArchive(fs.readFileSync(req.file.path));
      return imported.ok
        ? res.status(201).json({ card: studioCard(imported.card, media().viewer()) })
        : res.status(422).json({ errors: imported.errors });
    } catch (error) {
      return next(error);
    } finally {
      fs.rmSync(req.file.path, { force: true });
    }
  }

  async function exportRecipe(req, res, next) {
    const current = found(req, res);
    if (!current) return undefined;
    const { filename, files } = recipe.exportCard(current);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
    return writeZip(files, res).catch((error) => (res.headersSent ? res.destroy(error) : next(error)));
  }

  return {
    create, exportRecipe, guestRead, importRecipe, move, order, preview, publish, publishedCount, receiveRecipe, remove, update, view,
  };
}

module.exports = { buildEstateCardsController };
