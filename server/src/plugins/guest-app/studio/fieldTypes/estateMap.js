/**
 * `estateMap` — the cards of the estate map (specs/guest-app/guest-app-estate-map.md rules 18-24): the list, the map and the open card. Every change is an operation
 * (`create`, `update`, `move`, `order`, `publish`, `remove`) that answers the fresh `value`; a refused card answers `422 { code: 'INVALID_CARD', errors: { 'estateMap.<field>': message } }`.
 * `preview` answers the card being edited as a guest reads it; `upload` and `uploadVideo` fill the media library.
 *
 * value: `{ center, maxKm, defaultView, cards: [{ id, title, teaser, coverMediaId, cover, lat, lng, view, fromArrival, published, blocks }] }`.
 */

const { CARD_BLOCK_TYPES, MAX_BLOCKS } = require('../../estateCards');
const { CATEGORIES } = require('../../places');
const { StudioError, invoke, invokeOk } = require('../util');
const { BLOCK_TYPES } = require('./booklet');
const { uploadOp, uploadVideoOp } = require('./media');

// Rule 19 — a starting model only pre-fills blocks; an empty block is the Studio's, the server stores none.
const MODELS = Object.freeze([
  { key: 'animals', label: 'Animaux', blocks: [{ type: 'text', data: {} }, { type: 'portraits', data: {} }, { type: 'callout', data: { tone: 'info' } }] },
  { key: 'history', label: 'Histoire d’un lieu', blocks: [{ type: 'text', data: {} }, { type: 'timeline', data: {} }, { type: 'beforeAfter', data: {} }] },
  { key: 'discover', label: 'À découvrir', blocks: [{ type: 'text', data: {} }, { type: 'gallery', data: {} }] },
  { key: 'blank', label: 'Page blanche', blocks: [] },
]);

const viewOf = (frame) => frame.deps.controllers.estate.view();

/** One card operation: the controller's answer, its refusals as the Studio draws them, then the fresh list. */
async function run(frame, handler, request) {
  const { status, body } = await invoke(handler, request);
  if (status === 404) throw new StudioError(404, { code: 'CARD_NOT_FOUND', message: 'Cette fiche n’existe plus.' });
  if (status === 422) {
    const errors = Object.fromEntries(body.errors.map(({ field, message }) => [`estateMap.${field}`, message]));
    throw new StudioError(422, { code: 'INVALID_CARD', message: body.errors[0].message, errors });
  }
  return { card: body, value: viewOf(frame) };
}

const idOf = (body) => String(body && body.id);

/** The buttons' targets: every booklet page, and the articles sold in at least one lodging. */
async function targetsOf(frame) {
  const pages = frame.bookletTargets().flatMap((t) => frame.deps.models.booklet().lodgingBooklet(t.scope).pages);
  const items = (await Promise.all(frame.placeInstances('lodging')
    .map((l) => invokeOk(frame.deps.controllers.items.list, { query: { propertyId: String(l.id) } })))).flat().filter((i) => i.sold);
  return {
    pages: [...new Map(pages.map((p) => [p.slug, { slug: p.slug, title: p.title.fr }])).values()],
    soldItems: [...new Map(items.map((i) => [`${i.kind}:${i.id}`, { kind: i.kind, id: i.id, title: i.title }])).values()],
  };
}

module.exports = {
  type: 'estateMap',
  saveable: false,
  MODELS,
  read: (def, frame) => viewOf(frame),
  props: async (def, frame) => ({
    models: MODELS,
    blockTypes: CARD_BLOCK_TYPES.map((type) => BLOCK_TYPES.find((b) => b.type === type)),
    placeCategories: CATEGORIES.map((c) => ({ key: c.key, label: c.fr })),
    ...(await targetsOf(frame)),
    limits: {
      title: 80, teaser: 120, blocks: MAX_BLOCKS, photoWidth: 2400, videoBytes: 100 * 1024 * 1024,
    },
    texts: {
      addLabel: 'Ajouter',
      importLabel: 'Importer',
      exportLabel: 'Exporter',
      emptyMessage: 'Aucune fiche',
      unplaced: 'À placer',
      dragHint: 'Glisser sur la carte',
      dragHandle: 'Placer {title}',
      placeHint: 'Toucher la carte pour placer la fiche.',
      newCard: 'Nouvelle fiche',
      untitled: 'Sans titre',
      needTitle: 'Il manque le titre.',
      needCover: 'Il manque la photo de couverture.',
      needPosition: 'Il manque la position sur la carte.',
      saveFirst: 'Enregistrer d’abord.',
      viewHint: 'Tourner et zoomer la carte.',
      mapTwoFingers: 'Deux doigts pour déplacer la carte',
      mapWheel: 'Ctrl ou ⌘ + molette pour zoomer',
      mapUnavailable: 'Carte indisponible sur cet appareil.',
      importRefused: 'Import refusé',
      online: 'En ligne',
      draft: 'Brouillon',
      visibility: 'Visible',
      visibleNow: 'Tout de suite',
      visibleFromArrival: 'À partir du jour d’arrivée',
      title: 'Titre',
      titleEn: 'Title (English)',
      teaser: 'Accroche',
      teaserEn: 'Teaser (English)',
      cover: 'Couverture',
      viewTitle: 'Vue',
      setView: 'Régler la vue',
      keepView: 'Garder cette vue',
      resetView: 'Vue par défaut',
      blocks: 'Contenu',
      addBlock: 'Ajouter un bloc',
      removeBlock: 'Retirer ce bloc',
      preview: 'Aperçu',
      moveUp: 'Monter {title}',
      moveDown: 'Descendre {title}',
      removeLabel: 'Supprimer',
      confirmRemove: { title: 'Supprimer cette fiche ?', message: '« {title} » disparaît de la carte. Ses photos restent dans la photothèque.', confirmLabel: 'Supprimer' },
      saved: 'Enregistré.',
      removed: 'Fiche supprimée.',
      imported: 'Fiche importée en brouillon.',
      photoFormats: 'JPG, PNG ou WEBP. Une photo HEIC se convertit depuis Safari.',
      videoFormats: 'MP4 ou MOV en H.264, 100 Mo au plus.',
    },
  }),
  validate: () => ({ skip: true }),
  ops: {
    create: (def, frame, body) => run(frame, frame.deps.controllers.estate.create, { body: body.card }),
    update: (def, frame, body) => run(frame, frame.deps.controllers.estate.update, { params: { id: idOf(body) }, body: body.card }),
    move: (def, frame, body) => run(frame, frame.deps.controllers.estate.move, { params: { id: idOf(body) }, body }),
    order: (def, frame, body) => run(frame, frame.deps.controllers.estate.order, { body }),
    publish: (def, frame, body) => run(frame, frame.deps.controllers.estate.publish, { params: { id: idOf(body) }, body }),
    remove: (def, frame, body) => run(frame, frame.deps.controllers.estate.remove, { params: { id: idOf(body) } }),
    preview: (def, frame, body) => run(frame, frame.deps.controllers.estate.preview, { body }),
    upload: uploadOp,
    uploadVideo: uploadVideoOp,
  },
};
