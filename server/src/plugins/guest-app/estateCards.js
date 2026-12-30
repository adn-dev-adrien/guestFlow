/**
 * « Le domaine » — the cards of the estate map (specs/guest-app/guest-app-estate-map.md rules 12a-17). Pure: a card comes in, the
 * stored shape or one refusal per field goes out, and the guest's payload is built from the stored cards. No database, no request.
 */

const sdk = require('../sdk');
const { blockView, pick } = require('./booklet');
const { mediaIdsOf, validateBlockData, validateText } = require('./bookletBlocks');
const { distanceKm } = require('./places');

const { toParisIso, wallClockToDate } = sdk.coreModule('stayWindow');

const CARD_BLOCK_TYPES = Object.freeze(['text', 'image', 'gallery', 'callout', 'faq', 'button', 'portraits', 'timeline', 'beforeAfter', 'video']);
const CARD_FIELDS = Object.freeze(['title', 'teaser', 'coverMediaId', 'lat', 'lng', 'view', 'fromArrival', 'blocks']);
const DEFAULT_VIEW = Object.freeze({ zoom: 18.4, bearing: 0, pitch: 56 });
const VIEW_RANGES = Object.freeze({ zoom: [12, 21], bearing: [-180, 360], pitch: [0, 75] });
const MAX_KM = 5;
const MAX_BLOCKS = 60;
const MAX_TITLE = 80;
const MAX_TEASER = 120;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** → `{ lat, lng }` or `{ error }`: a position within `MAX_KM` of the establishment (spec §3, edge cases). */
function checkPosition(lat, lng, estate) {
  if (!(Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180)) return { error: 'La position est invalide.' };
  if (distanceKm(estate, { lat, lng }) > MAX_KM) return { error: `Ce point est à plus de ${MAX_KM} km du domaine.` };
  return { lat, lng };
}

function checkView(view) {
  if (view === undefined || view === null) return { view: DEFAULT_VIEW };
  const ok = isObject(view) && Object.entries(VIEW_RANGES).every(([key, [min, max]]) => Number.isFinite(view[key]) && view[key] >= min && view[key] <= max);
  return ok ? { view: { zoom: view.zoom, bearing: view.bearing, pitch: view.pitch } } : { error: 'La vue est invalide.' };
}

/**
 * → `{ card }` (the stored shape) or `{ errors: [{ field, message }] }`, every refused field at once. Without a chosen cover, the
 * card's first photo becomes it (rule 22).
 */
function validateCard(input, { estate }) {
  if (!isObject(input) || Object.keys(input).some((key) => !CARD_FIELDS.includes(key))) return { errors: [{ field: 'card', message: 'Fiche invalide.' }] };
  const errors = [];
  const refuse = (field, message) => errors.push({ field, message });

  const title = validateText(input.title, 'Le titre', { max: MAX_TITLE });
  if (title.error || !title.value) refuse('title', title.error || 'Le titre est obligatoire en français.');
  const teaser = validateText(input.teaser === null ? undefined : input.teaser, 'L’accroche', { max: MAX_TEASER, optional: true });
  if (teaser.error) refuse('teaser', teaser.error);

  const cover = input.coverMediaId ?? null;
  if (cover !== null && !(Number.isInteger(cover) && cover > 0)) refuse('coverMediaId', 'La photo de couverture est invalide.');

  let position = { lat: null, lng: null };
  if ((input.lat ?? null) !== null || (input.lng ?? null) !== null) {
    position = checkPosition(input.lat, input.lng, estate);
    if (position.error) refuse('position', position.error);
  }
  const view = checkView(input.view);
  if (view.error) refuse('view', view.error);
  if (input.fromArrival !== undefined && typeof input.fromArrival !== 'boolean') refuse('fromArrival', 'Préciser quand la fiche est visible.');

  const given = input.blocks ?? [];
  const blocks = [];
  if (!Array.isArray(given) || given.length > MAX_BLOCKS) refuse('blocks', `Une fiche compte au plus ${MAX_BLOCKS} blocs.`);
  else {
    given.forEach((block, index) => {
      if (!isObject(block) || !CARD_BLOCK_TYPES.includes(block.type)) { refuse(`blocks[${index}]`, 'Type de bloc inconnu.'); return; }
      const checked = validateBlockData(block.type, block.data);
      if (checked.error) refuse(`blocks[${index}]`, checked.error);
      else blocks.push({ type: block.type, data: checked.data });
    });
  }
  if (errors.length) return { errors };
  return {
    card: {
      title: title.value,
      teaser: teaser.value || null,
      coverMediaId: cover ?? blocks.flatMap((b) => mediaIdsOf(b.type, b.data))[0] ?? null,
      lat: position.lat,
      lng: position.lng,
      ...view.view,
      fromArrival: Boolean(input.fromArrival),
      blocks,
    },
  };
}

/** Rule 17 — what an online card still lacks, one refusal per field. */
const onlineRefusals = (card) => [
  ...(card.coverMediaId ? [] : [{ field: 'coverMediaId', message: 'Il faut une photo de couverture pour mettre la fiche en ligne.' }]),
  ...(card.lat === null || card.lng === null ? [{ field: 'position', message: 'Placez la fiche sur la carte pour la mettre en ligne.' }] : []),
];

const viewOf = (card) => ({ zoom: card.zoom, bearing: card.bearing, pitch: card.pitch });

/** An open card as a guest reads it: one language, its blocks resolved like a booklet page's. */
function openCard(card, context) {
  const { lang, mediaOf } = context;
  return {
    id: card.id,
    title: pick(card.title, lang),
    lat: card.lat,
    lng: card.lng,
    cover: card.coverMediaId ? mediaOf(card.coverMediaId, lang) : null,
    locked: false,
    teaser: pick(card.teaser, lang),
    view: viewOf(card),
    blocks: card.blocks.map((block) => blockView(block, context)).filter(Boolean),
  };
}

/**
 * Rules 12a-12c — the guest's payload of the online cards, in their order. `arrivalDate` is the stay's (or the bath session's) day,
 * null for a visitor; a card kept for the arrival carries its title, cover and position only until 00:00 Europe/Paris that day.
 */
function guestPayload(cards, {
  center, arrivalDate, now, ...context
}) {
  const opensAt = arrivalDate ? wallClockToDate(arrivalDate, '00:00') : null;
  const locked = Boolean(opensAt && now < opensAt);
  return {
    center,
    cards: cards.map((card) => {
      if (!(card.fromArrival && locked)) return openCard(card, context);
      const {
        id, title, lat, lng, cover,
      } = openCard({ ...card, blocks: [] }, context);
      return {
        id, title, lat, lng, cover, locked: true, opensAt: toParisIso(opensAt),
      };
    }),
  };
}

module.exports = {
  CARD_BLOCK_TYPES, DEFAULT_VIEW, MAX_BLOCKS, MAX_KM, checkPosition, guestPayload, onlineRefusals, openCard, validateCard,
};
