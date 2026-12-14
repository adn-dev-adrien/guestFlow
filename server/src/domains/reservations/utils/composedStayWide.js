/**
 * The stay-wide catalogue of a composed stay (specs/reservations/composed-stay-shared-options.md rules 3-8): the articles bought for the party, not for a house
 * (`options.stayWide`), read once for the whole stay whichever included properties offer them. Pure: no database, no clock.
 *
 *   buildStayWide({ properties, nights, soldIds }) → { options, timedOptions, defaultOptionIds }
 *     properties   the included properties, the lead first (largest first): `{ propertyId, persons, freeUnits, catalogue: Map<optionId, option>, defaultOptionIds: Set, defaultOfferedOptionIds: Set }`
 *                  — `freeUnits === false` is a privatization (no catalogue free unit, rule 6; its « Comprise » still counts, rule 7), the catalogue already holds
 *                    each property's own price and free units
 *     nights       the stay's nights (a « Comprise » per-night or per-person-per-night article counts them, rule 7)
 *     soldIds      the articles a stored stay already sold stay-wide: kept stay-wide even if the catalogue flag was unticked since (rule 10)
 *   options        Map<optionId, option> — the common article, priced at the HIGHEST of the properties that offer it (rule 4), its free units the SUM of theirs plus the
 *                  people placed where it is « Comprise » (rules 6, 7); never an engine-derived article
 *   timedOptions   Map<optionId, option> — « Arrivée anticipée » / « Départ tardif », matched by type across the properties (rule 3), at the highest price; the lead's option when
 *                  the lead offers one, else the first property's
 *   defaultOptionIds  the stay-wide articles an included property's defaults pre-select (rule 8), once each
 *   includedOptionIds the ones an included property marks « Comprise » (rule 7): the guard keeps them on the stay
 */
const articles = require('../../pricing/utils/pricing/articles');
const { isCleaningOption } = require('../../pricing/utils/cleaningOption');

const TIMED_TYPES = Object.freeze(['early_check_in', 'late_check_out']);

const flag = (value) => Number(value || 0) === 1;
// Engine-derived articles keep their own per-property logic (the cots, the merged cleaning): never stay-wide.
const isStayWideEligible = (option) => option.autoOptionType !== 'baby_bed' && !isCleaningOption(option) && Number(option.countsAsBedLinen || 0) !== 1;

function highest(options) {
  const prices = options.map((option) => Number(option.price) || 0);
  return Math.max(...prices);
}

function buildStayWide({ properties, nights, soldIds = new Set() }) {
  const options = new Map();
  const timedOptions = new Map();
  const defaultOptionIds = new Set();
  const includedOptionIds = new Set();
  const asStayWide = (option, ownerId) => flag(option.stayWide) || soldIds.has(Number(ownerId));

  // The articles by id across the properties, the lead's own row first.
  const offered = new Map();
  properties.forEach((property) => {
    property.catalogue.forEach((option, optionId) => {
      if (!isStayWideEligible(option) || TIMED_TYPES.includes(option.autoOptionType) || !asStayWide(option, optionId)) return;
      if (!offered.has(optionId)) offered.set(optionId, []);
      offered.get(optionId).push({ property, option });
    });
  });
  offered.forEach((offers, optionId) => {
    const base = offers[0].option;
    const comprise = offers
      .filter(({ property }) => property.defaultOfferedOptionIds.has(optionId))
      .reduce((sum, { property, option }) => sum + articles.unitsPerQuantity(option.priceType, Math.max(0, Number(property.persons) || 0), nights), 0);
    options.set(optionId, {
      ...base,
      price: highest(offers.map(({ option }) => option)),
      freeUnits: offers.reduce((sum, { option }) => sum + Math.max(0, Number(option.freeUnits) || 0), 0) + comprise,
      stayWide: 1,
      propertyIds: offers.map(({ property }) => property.propertyId),
    });
    if (offers.some(({ property }) => property.defaultOptionIds.has(optionId))) defaultOptionIds.add(optionId);
    if (comprise > 0) includedOptionIds.add(optionId);
  });

  TIMED_TYPES.forEach((type) => {
    const offers = [];
    properties.forEach((property) => {
      property.catalogue.forEach((option) => {
        if (option.autoOptionType === type && isStayWideEligible(option) && flag(option.stayWide)) offers.push({ property, option });
      });
    });
    if (offers.length === 0) return;
    const common = { ...offers[0].option, price: highest(offers.map(({ option }) => option)), stayWide: 1 };
    timedOptions.set(Number(common.id), common);
  });

  return { options, timedOptions, defaultOptionIds, includedOptionIds };
}

module.exports = { buildStayWide, isStayWideEligible, TIMED_TYPES };
