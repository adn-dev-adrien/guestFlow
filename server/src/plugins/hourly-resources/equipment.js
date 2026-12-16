/**
 * The equipment per person of an hourly resource (specs/resources/per-person-equipment.md rules 1-7): one catalogue article (« Peignoir »), billed per unit, whose
 * count the engine decides — never a client. The plugin speaks only of « équipement par personne »; the article's own name is what screens show.
 *
 *   billedUnits({ customer, people, count, included })   rules 5-6: an outside customer pays `max(0, people − included)`, a hosted guest the typed count
 *   createEquipment({ db, standaloneSale })              → { of(resource), line(resource, units, fulfilmentRef, label?), validate(body, stored), maxPeopleOf(resource) }
 *       of(resource)   `{ articleRef, label, included, archived }` | null (rule 2: no article, every rule is inert)
 *       line(…)        the engine's priced line of `units` of the article, in the shape of a fulfilled line of the core's sale document (it is billed as a quantity on the
 *                      article's own family, never through `per_person`, so a sale with no stay never answers NEEDS_STAY); null when there is nothing to bill.
 *                      `label` (rule 27: EXTRA_PERSON_LABEL for an outside customer) replaces the article's name on the line; omitted, the article's name stays
 *       validate(…)    the resource save's checks (rule 1, edge cases), `[{ field, message }]`
 *
 * Pure but for the catalogue read (`db`) and the sale's quote (`standaloneSale`).
 */

const sdk = require('../sdk');

const REF = /^(option|resource):([1-9]\d*)$/;
const DEFAULT_MAX_PEOPLE = 20;
/** Rule 27 — what an outside customer and the team's documents read for the equipment; the article's own name (« Peignoir ») stays the hosted guests' word. */
const EXTRA_PERSON_LABEL = 'Personne supplémentaire';
const FAMILIES_THAT_COUNT_UNITS = Object.freeze(['fixed', 'perUnit']);
const LINE_FIELDS = Object.freeze(['label', 'detail', 'quantity', 'unitCents', 'totalCents', 'catalogueCents', 'offered', 'vatClass', 'components']);

const whole = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);

/** Rules 5-6 — the units to bill. */
function billedUnits({
  customer, people = 0, count = 0, included = 0,
}) {
  if (customer === 'hosted') return whole(Number(count));
  return Math.max(0, whole(Number(people)) - whole(Number(included)));
}

function createEquipment({ db, standaloneSale = () => sdk.coreModule('standaloneSale') }) {
  const articles = () => sdk.coreModule('articles');
  const rowOf = (articleRef) => {
    const match = REF.exec(String(articleRef || ''));
    if (!match) return null;
    const table = match[1] === 'option' ? 'read_options' : 'read_resources';
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(match[2]));
    return row ? { kind: match[1], row } : null;
  };

  const maxPeopleOf = (resource) => (Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : DEFAULT_MAX_PEOPLE);

  function of(resource) {
    if (!resource || !resource.equipmentArticleRef) return null;
    const found = rowOf(resource.equipmentArticleRef);
    if (!found) return null;
    const article = articles().makeArticle(found.row, { kind: found.kind });
    return {
      articleRef: resource.equipmentArticleRef,
      label: article.config.label,
      included: whole(Number(resource.equipmentIncludedExternal)),
      archived: Boolean(found.row.archivedAt),
    };
  }

  // specs/linen/bathrobe-stay-option.md rule 2 — a hosted guest pays the PROPERTY's price of the article: `propertyId` names the stay's property.
  function propertyPriceOf(articleRef, propertyId) {
    const optionId = Number(String(articleRef).replace(/^option:/, ''));
    if (!(Number(propertyId) > 0) || !(optionId > 0)) return undefined;
    return sdk.coreModule('catalogue').optionPriceOverride(sdk.coreModule('database'), optionId, Number(propertyId));
  }

  function line(resource, units, fulfilmentRef, label = null, propertyId = null) {
    const equipment = of(resource);
    if (!equipment || !(units > 0)) return null;
    const answer = standaloneSale().quote({ lines: [{ articleRef: equipment.articleRef, quantity: units, confirmed: true }] });
    if (answer.status !== 200 || (answer.refusals && answer.refusals.length) || !answer.document.lines[0]) {
      const refusal = answer.refusals && answer.refusals[0];
      return { refusal: { code: refusal ? refusal.code : 'PRICE_UNAVAILABLE', message: refusal ? refusal.message : 'Prix indisponible.' } };
    }
    const priced = answer.document.lines[0];
    const override = propertyPriceOf(equipment.articleRef, propertyId);
    const unitCents = override ? Math.round(Number(override.price) * 100) : priced.unitCents;
    const totalCents = override ? unitCents * units : priced.totalCents;
    return {
      line: {
        articleRef: priced.articleKey,
        family: 'fixed',
        ...Object.fromEntries(LINE_FIELDS.filter((field) => priced[field] !== undefined).map((field) => [field, priced[field]])),
        ...(override ? { unitCents, totalCents } : {}),
        ...(label ? { label } : {}),
        fulfilmentRef,
      },
      label: equipment.label,
      units,
    };
  }

  // Rule 1, edge cases — the equipment of the save: judged on the stored resource under the payload, like the rates.
  function validate(body, stored = null) {
    const payload = { ...(stored || {}), ...(body || {}) };
    const details = [];
    if (payload.priceType !== 'per_hour' || !payload.equipmentArticleRef) return details;
    const found = rowOf(payload.equipmentArticleRef);
    if (!found) {
      details.push({ field: 'equipmentArticleRef', message: 'Article introuvable dans le catalogue.' });
      return details;
    }
    if (found.kind !== 'option') {
      details.push({ field: 'equipmentArticleRef', message: 'Seul un article du catalogue des options peut servir d’équipement.' });
      return details;
    }
    const unchanged = stored && stored.equipmentArticleRef === payload.equipmentArticleRef;
    if (found.row.archivedAt && !unchanged) details.push({ field: 'equipmentArticleRef', message: 'Article archivé : en choisir un autre.' });
    const article = articles().makeArticle(found.row, { kind: found.kind });
    if (!FAMILIES_THAT_COUNT_UNITS.includes(article.family)) {
      details.push({ field: 'equipmentArticleRef', message: 'Le prix de cet article dépend du séjour : choisir un article au prix fixe par unité.' });
    }
    const included = Number(payload.equipmentIncludedExternal === undefined || payload.equipmentIncludedExternal === '' ? 0 : payload.equipmentIncludedExternal);
    if (!Number.isInteger(included) || included < 0) details.push({ field: 'equipmentIncludedExternal', message: 'Nombre entier de 0 au maximum de personnes.' });
    else if (included > maxPeopleOf(payload)) details.push({ field: 'equipmentIncludedExternal', message: 'Au plus le nombre maximum de personnes de la séance.' });
    return details;
  }

  return {
    of, line, validate, maxPeopleOf,
  };
}

module.exports = {
  createEquipment, billedUnits, DEFAULT_MAX_PEOPLE, EXTRA_PERSON_LABEL,
};
