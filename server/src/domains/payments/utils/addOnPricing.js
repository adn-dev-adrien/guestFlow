/**
 * addOnPricing — the price of each step of an add-on sold outside a stay, asked of the pricing engine for the outside customer the same way a price request prices the
 * line, so a figure read here is the figure the request answers (specs/gift-vouchers/gift-voucher-campaigns.md rule 64, specs/site/site-outside-resource-booking.md rule 37). Shared by every
 * plugin that offers add-ons outside a stay (a campaign's add-ons, the site's session options): the page reads the tables and adds nothing.
 *
 *   createAddOnPricing({ engine, priceTypeOf }) → { addOn, priced }
 *     engine.quote({ lines }) → the standalone sale quote (`status`, `refusals`, `document.lines[].totalCents`)
 *     priceTypeOf(articleRef) → the article's `priceType`, or undefined (default: the catalogue's own row of the reference)
 *   addOn(articleRef, maxQty, { moment? })  → { unitLabel, linear, prices: [{ qty, cents }], fromPrice? }   for 1 … maxQty; a quantity the engine cannot price ends the table.
 *       `moment` (`{ band, period }`, specs/options/option-day-evening-prices.md rule 10 bis) prices the table at that slot's cell. Without one, a moment-priced option lists the lowest of its
 *       four prices per quantity and says so with `fromPrice: true` (« dès »)
 *   unitLabelOf(priceType)     → what a unit is counted in: « l’unité », « par personne », « par jour », « par personne / jour » (the catalogue and the settings page show it as given)
 *   priced([{ articleRef, label, maxQty }], { moment? }) → the same entries with `addOn`'s fields plus `category` (trimmed, '' when none) and `alwaysVisible` (always false: no property to read a pin from, specs/options/option-pin-per-property.md rule 5,
 *                                            false for a resource article), those the engine cannot price at all left out (specs/site/site-outside-resource-booking.md rule 46)
 *   groupsOf(entries)          → [{ category, articleRefs }] ready to draw: the group of '' first (omitted when empty), then one group per category placed where its first article sits
 */
const { normalizeCategory } = require('../../catalogue/utils/optionGrouping');

// What one unit of each price type is counted in, from the words of `PRICE_TYPE_LABELS`: an add-on sold outside a stay is a count (« l'unité ») or priced per person; the
// per-day types only exist in a stay (a hosted list).
const UNIT_LABELS = Object.freeze({
  per_person: 'par personne',
  per_participant_progressive: 'par personne',
  per_night: 'par jour',
  per_person_per_night: 'par personne / jour',
});
const unitLabelOf = (priceType) => UNIT_LABELS[priceType] || 'l’unité';

function catalogueTypeOf(articleRef) {
  const found = require('../models/standaloneSalesModel').catalogueRow(articleRef);
  return found ? require('../../pricing/utils/pricing/articles').makeArticle(found.row, { kind: found.kind }).config.priceType : undefined;
}

const MOMENTS = Object.freeze([
  { band: 'day', period: 'week' }, { band: 'evening', period: 'week' }, { band: 'day', period: 'weekend' }, { band: 'evening', period: 'weekend' },
]);

function momentPricedInCatalogue(articleRef) {
  const found = require('../../payments/models/standaloneSalesModel').catalogueRow(articleRef);
  return Boolean(found && found.kind === 'option' && Number(found.row.momentPricing || 0) === 1);
}

/** Where the catalogue puts an article: its category and whether it stays above the fold. A resource article (and a reference the catalogue does not know) has neither. */
function placeOf(articleRef) {
  const found = require('../models/standaloneSalesModel').catalogueRow(articleRef);
  if (!found || found.kind !== 'option') return { category: '', alwaysVisible: false };
  return { category: normalizeCategory(found.row.category), alwaysVisible: false };
}

/** The entries' groups in the list's order: the ungrouped ones first, then each category where its first article sits, each listing its articles in the list's order. */
function groupsOf(entries) {
  const byCategory = new Map();
  for (const entry of entries) {
    const category = entry.category || '';
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push(entry.articleRef);
  }
  const groups = [...byCategory].map(([category, articleRefs]) => ({ category, articleRefs }));
  return [...groups.filter((g) => g.category === ''), ...groups.filter((g) => g.category !== '')];
}

function createAddOnPricing({ engine, priceTypeOf = catalogueTypeOf, momentPricedOf = momentPricedInCatalogue }) {
  function addOn(articleRef, maxQty, { moment = null } = {}) {
    const prices = [];
    const fromPrice = !moment && momentPricedOf(articleRef);
    for (let qty = 1; qty <= maxQty; qty += 1) {
      const at = fromPrice ? MOMENTS : [moment];
      const answers = at.map((one) => engine.quote({ lines: [{ articleRef, quantity: qty, ...(one ? { moment: one } : {}) }] }));
      if (answers.some((answer) => answer.status !== 200 || answer.refusals.length || answer.document.lines.length !== 1)) break;
      prices.push({ qty, cents: Math.min(...answers.map((answer) => answer.document.lines[0].totalCents)) });
    }
    const priceType = priceTypeOf(articleRef);
    return {
      unitLabel: unitLabelOf(priceType),
      linear: priceType !== 'per_participant_progressive',
      prices,
      ...(fromPrice ? { fromPrice: true } : {}),
    };
  }

  /** Each add-on of `list` with its price table; one the engine cannot sell outside a stay at all (no price for a single unit) is left out, as the price request would refuse it. */
  const priced = (list, { moment = null } = {}) => list.map((entry) => ({ ...entry, ...addOn(entry.articleRef, entry.maxQty, { moment }), ...placeOf(entry.articleRef) })).filter((entry) => entry.prices.length > 0);

  return { addOn, priced };
}

module.exports = { createAddOnPricing, unitLabelOf, groupsOf };
