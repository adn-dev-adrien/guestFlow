/** A card of the estate map as the Studio edits it, and what it sends back (specs/guest-app/guest-app-estate-map.md rules 13, 17, 19). */
import { emptyData } from '../components/BlockEditor';
import { newBlock, normalised, storedShape } from './pageDraft';

export const NEW_ID = 'new';

export function formOf(card) {
  return {
    title: { fr: '', en: '', ...card.title },
    teaser: { fr: '', en: '', ...card.teaser },
    coverMediaId: card.coverMediaId || null,
    lat: card.lat ?? null,
    lng: card.lng ?? null,
    view: card.view,
    fromArrival: Boolean(card.fromArrival),
    blocks: (card.blocks || []).map((b) => newBlock(b.type, normalised(b))),
  };
}

/** A starting model pre-fills empty blocks (rule 19). */
export const formOfModel = (model, view) => formOf({
  view, blocks: model.blocks.map((b) => ({ type: b.type, data: { ...emptyData(b.type), ...b.data } })),
});

const same = (a, b) => JSON.stringify(storedShape(a)) === JSON.stringify(storedShape(b));
const untouched = (block) => same(block.data, emptyData(block.type));

/** → `{ card, keys }`: the server refuses an empty block, so untouched ones stay out; `keys[i]` names the block sent at `i`. */
export function inputOf(form) {
  const sent = form.blocks.filter((b) => !untouched(b));
  return {
    card: {
      title: storedShape(form.title) || { fr: '' },
      teaser: storedShape(form.teaser) || null,
      coverMediaId: form.coverMediaId,
      lat: form.lat,
      lng: form.lng,
      view: form.view,
      fromArrival: form.fromArrival,
      blocks: sent.map(({ type, data }) => ({ type, data })),
    },
    keys: sent.map((b) => b.key),
  };
}

export const isChanged = (form, saved) => !same(inputOf(form).card, inputOf(saved).card);

export const isPlaced = (card) => Number.isFinite(card.lat) && Number.isFinite(card.lng);

/** The server's refusals (`estateMap.<field>`) by field, those of a block by the block's key. */
export function refusalsOf(errors, keys) {
  const fields = {};
  const blocks = {};
  Object.entries(errors).forEach(([path, message]) => {
    const field = path.replace(/^estateMap\./, '');
    const index = /^blocks\[(\d+)\]/.exec(field);
    if (index) blocks[keys[index[1]]] = message;
    else fields[field] = message;
  });
  return { fields, blocks };
}

const clamp = (value, min, max) => Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;

/** The map's camera as a card's view, inside the ranges the server accepts. */
export const viewOfCamera = ({ zoom, bearing, pitch }) => ({ zoom: clamp(zoom, 12, 21), bearing: clamp(bearing, -180, 360), pitch: clamp(pitch, 0, 75) });
