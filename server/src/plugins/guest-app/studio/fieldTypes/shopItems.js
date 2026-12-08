/**
 * `shopItems` — the articles linked to a lodging in GuestFlow and how the app presents those it sells (specs/guest-app/guest-app.md rules 22-24, 37bis, 39, 48, 50). The price,
 * the title, the category and the stock are GuestFlow's: shown, changed there (`link`). The sell switch and the presentation are saved with the bar, judged by today's
 * `itemInputError` and written by today's items model — all or nothing.
 *
 * value: `[{ kind, id, title, subtitle, link, sellable, sold, mediaId, shortDescriptionFr, shortDescriptionEn, maxQuantity, needsStaff, leadMinutes, stockable, stock, stockBadge, stockLine,
 *            price, priceLabel, priceUnitLabel, category }]`. The Studio sends back, for each article, `{ kind, id, sold, mediaId, shortDescriptionFr, shortDescriptionEn, maxQuantity, needsStaff, leadMinutes }`.
 */

const { itemInputError, toPatch } = require('../../controllers/itemsController');
const { sellabilityOf } = require('../../sellable');
const { invokeOk } = require('../util');

const FIELDS = ['sold', 'mediaId', 'shortDescriptionFr', 'shortDescriptionEn', 'maxQuantity', 'needsStaff', 'leadMinutes'];
const LINKS = Object.freeze({ option: '/parametres/options-ressources', resource: '/parametres/options-ressources?tab=resources' });

/** The stored presentation of an article, in the shape the Studio edits it. */
const storedOf = (kind, row) => ({
  sold: Number(row.sold) === 1,
  mediaId: row.mediaId ?? null,
  shortDescriptionFr: row.shortDescriptionFr || '',
  shortDescriptionEn: row.shortDescriptionEn || '',
  maxQuantity: Number(row.maxQuantity),
  needsStaff: kind === 'option' && Number(row.needsStaff) === 1,
  leadMinutes: Number(row.leadMinutes),
});

function stockBadge(stock) {
  if (!stock) return null;
  if (stock.soldOut || stock.out) return { status: 'error', label: 'Épuisé' };
  if (stock.tracked && stock.quantityLabel) {
    return { status: stock.alertBelow !== null && stock.left !== null && stock.left <= stock.alertBelow ? 'warning' : 'neutral', label: `Stock : ${stock.quantityLabel}` };
  }
  return null;
}

function stockLine(stock) {
  if (!stock || !stock.tracked) return 'Stock non suivi : l’article n’est jamais limité.';
  const parts = [stock.quantityLabel && `En stock : ${stock.quantityLabel}`, stock.heldLabel, stock.restockLine].filter(Boolean).join(' · ');
  return `${parts}${stock.soldOut ? ' · En rupture.' : ''}`;
}

async function listFor(frame) {
  const items = await invokeOk(frame.deps.controllers.items.list, { query: { propertyId: String(frame.id) } });
  return items.map((item) => ({
    ...item,
    subtitle: [item.category, [item.priceLabel, item.priceUnitLabel].filter(Boolean).join(' · ')].filter(Boolean).join(' · '),
    link: LINKS[item.kind],
    stockBadge: stockBadge(item.stock),
    stockLine: item.stockable ? stockLine(item.stock) : null,
  }));
}

module.exports = {
  listFor,
  type: 'shopItems',
  saveable: true,
  read: (def, frame) => listFor(frame),
  props: (def, frame) => ({
    intro: 'Un article touché règle sa vente dans l’app ; le prix, le titre et le stock se modifient dans GuestFlow.',
    emptyMessage: `Aucune option ni ressource n’est liée à ${frame.name} dans GuestFlow.`,
    links: LINKS,
    linkLabel: 'Modifier dans GuestFlow',
    labels: {
      sold: 'Vendu dans l’app',
      photo: 'Photo',
      shortDescriptionFr: 'Description courte',
      shortDescriptionEn: 'Short description (English)',
      maxQuantity: 'Quantité max. par commande',
      needsStaff: 'Préparé par l’équipe',
      leadMinutes: 'Délai de préparation (min)',
      noLead: 'Une ressource suit son planning : pas de délai de préparation.',
      stock: 'Stock',
      stockHelp: 'Le stock se règle dans GuestFlow seulement.',
      notSellable: 'Ne se vend pas dans l’app',
      isSold: 'Vendu dans l’app',
      notSold: 'Non vendu',
    },
    constraints: {
      shortDescription: { maxLength: 140 }, maxQuantity: { min: 1, max: 50 }, leadMinutes: { min: 0, max: 240 }, photoRatio: '1:1',
    },
  }),
  validate(def, value, frame, path) {
    if (value === null || value === undefined) return { value: [] };
    if (!Array.isArray(value)) return { errors: { [path]: 'La liste des articles est invalide.' } };
    const errors = {};
    const changes = [];
    value.forEach((entry, index) => {
      const at = `${path}.${index}`;
      const found = entry && frame.deps.models.items().get(entry.kind, Number(entry.id));
      if (!found) { errors[at] = 'Article introuvable'; return; }
      const stored = storedOf(entry.kind, found.item);
      const patch = Object.fromEntries(FIELDS.filter((f) => entry[f] !== undefined && entry[f] !== stored[f]).map((f) => [f, entry[f]]));
      if (!Object.keys(patch).length) return;
      const title = found.core.title;
      const refused = itemInputError(patch);
      if (refused) { errors[at] = `${title} : ${refused}`; return; }
      if (patch.sold === true && !sellabilityOf(entry.kind, found.core).ok) { errors[at] = `${title} : ${sellabilityOf(entry.kind, found.core).reason}`; return; }
      if (patch.mediaId && !frame.deps.models.items().mediaExists(patch.mediaId)) { errors[at] = `${title} : La photo est introuvable.`; return; }
      changes.push({ kind: entry.kind, id: Number(entry.id), patch });
    });
    return Object.keys(errors).length ? { errors } : { value: changes };
  },
  write(def, changes, frame) {
    changes.forEach(({ kind, id, patch }) => frame.deps.models.items().save(kind, id, toPatch(kind, patch)));
  },
};
