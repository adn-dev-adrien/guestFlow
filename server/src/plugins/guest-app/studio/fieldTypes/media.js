/**
 * `media` (a photo picker with its expected `ratio`) and `mediaLibrary` (the photo grid with upload and alt texts) — specs/guest-app/guest-app-studio-subject-interface.md
 * rule 7. Both go through the existing studio controller's validation (formats, sizes, alt ≤ 200); the upload is an operation like any other (rule 8).
 */

const { invokeOk } = require('../util');

const MIN_WIDTH = 1200;

const uploadOp = async (def, frame, body, req) => {
  const created = await invokeOk(frame.deps.controllers.studio.uploadMedia, { body: req.body, file: req.file });
  return { media: created };
};

const uploadVideoOp = async (def, frame, body, req) => ({
  media: await invokeOk(frame.deps.controllers.studio.uploadVideo, { body: req.body, file: req.file }),
});

const media = {
  type: 'media',
  saveable: true,
  props: (def) => ({
    ratio: (def.props && def.props.ratio) || null,
    removable: !def.props || def.props.removable !== false,
    emptyLabel: (def.props && def.props.emptyLabel) || 'Aucune photo',
    minWidth: MIN_WIDTH,
  }),
  validate(def, value, frame, path) {
    if (value === null || value === undefined) return { value: null };
    if (!(Number.isInteger(value) && value > 0)) return { errors: { [path]: 'La photo est invalide.' } };
    if (frame.deps.models.media().missing([value]).length) return { errors: { [path]: 'Une photo est introuvable.' } };
    return { value };
  },
  ops: {
    list: async (def, frame) => ({ media: frame.deps.models.media().list().map(frame.deps.models.media().adminView) }),
    upload: uploadOp,
    uploadVideo: uploadVideoOp,
  },
};

const mediaLibrary = {
  type: 'mediaLibrary',
  saveable: false,
  read: (def, frame) => frame.deps.models.media().list().map(frame.deps.models.media().adminView),
  props: () => ({
    minWidth: MIN_WIDTH,
    minWidthWarning: 'Moins de 1 200 px',
    maxAltLength: 200,
    help: 'JPG, PNG ou WEBP, 10 Mo au plus, gardées en 1 600, 800 et 400 px. Formats attendus : accueil 4:5 (16:9 sur ordinateur), couverture de page 3:2, article 1:1.',
    uploadLabel: 'Envoyer une photo',
    emptyMessage: 'Aucune photo pour l’instant.',
    altLabel: 'Texte alternatif',
  }),
  validate: () => ({ skip: true }),
  ops: {
    upload: uploadOp,
    uploadVideo: uploadVideoOp,
    saveAlt: async (def, frame, body) => {
      const updated = await invokeOk(frame.deps.controllers.studio.updateMedia, { params: { id: String(body && body.id) }, body: { altFr: body && body.altFr, altEn: body && body.altEn } });
      return { media: updated };
    },
  },
};

module.exports = { media, mediaLibrary, uploadOp, uploadVideoOp };
