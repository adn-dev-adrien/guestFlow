/**
 * arrivalDraft — the arrival SAS decisions as the server reads them (specs/sas/sas-arrival-total-server-side.md
 * rule 4): ONE object, sent to the preview while the operator works and to the commit at the end.
 * Intent only — no amount, no total, no price (rules 5-7, 15): the server prices everything.
 *
 * Input (all from the dialog's local state):
 *   activeKeys        — the pages of this run (a tri-state field is `undefined` when its page is absent)
 *   missingBed        — { [linenItemId]: qty } chosen on « Éléments de linge manquants »
 *   keptLines         — [{ customOptionId }] lines a previous run stored whose item no longer exists
 *   cleaningAdded, bathLinenAdded, bathrobeAdded — the upsell answers
 *   linenShown        — which articles the « linenOffers » page offered (`bathLinen`, `bathrobe`): an answer exists only for a shown one
 *   bathLinenPersons, bathrobeCount — the counts the operator typed (null = the server's own)
 *   soldSelections    — what the sale steps sell: [{ offer, occurrences, persons, units }]
 *   offered           — Set of offer keys (« Offrir »)
 *   pluginSteps       — the commit payload of the plugin steps that ran
 */

const EXISTING_REF = /^(option|resource|custom|extraGuests):(\d+)(?::(\d+))?$/;
const UPSELLS = ['cleaning', 'bathLinen', 'bathrobe'];

export default function buildArrivalDraft({
  activeKeys = [], missingBed = {}, keptLines = [], cleaningAdded, bathLinenAdded, bathrobeAdded,
  linenShown = [], bathLinenPersons = null, bathrobeCount = null,
  soldSelections = [], offered = new Set(), pluginSteps = {},
}) {
  const ran = (key) => activeKeys.includes(key);
  // The towels page is one page for two articles: a step that did not run, or an article it did not offer, has no answer.
  const asked = (key) => ran('linenOffers') && linenShown.includes(key);
  return {
    linenItems: Object.entries(missingBed)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([itemId, qty]) => ({ itemId: Number(itemId), qty: Number(qty), offered: offered.has(`bed:${itemId}`) })),
    keptLines: keptLines.map((l) => ({
      customOptionId: Number(l.customOptionId), offered: offered.has(`kept:${Number(l.customOptionId)}`),
    })),
    cleaningAdded: ran('cleaning') ? Boolean(cleaningAdded) : undefined,
    bathLinenAdded: asked('bathLinen') ? Boolean(bathLinenAdded) : undefined,
    bathrobeAdded: asked('bathrobe') ? Boolean(bathrobeAdded) : undefined,
    ...(asked('bathLinen') && bathLinenAdded && bathLinenPersons != null ? { bathLinenPersons: Number(bathLinenPersons) } : {}),
    ...(asked('bathrobe') && bathrobeAdded && bathrobeCount != null ? { bathrobeCount: Number(bathrobeCount) } : {}),
    // The array is the WHOLE selection; `undefined` = neither sale step ran.
    soldOptions: (ran('breakfastSale') || ran('cateringAsk'))
      ? soldSelections.map((s) => (s.occurrences
        ? { optionId: s.offer.optionId, occurrences: s.occurrences, persons: s.persons }
        : (s.persons != null
          ? { optionId: s.offer.optionId, persons: s.persons }
          : { optionId: s.offer.optionId, units: s.units })))
      : undefined,
    // One « Offrir » input (specs/pricing/pricing-components.md rule 14): the two upsells, then the authoritative offered set of the
    // pre-existing complement lines (absent from it = billed).
    offered: [
      ...UPSELLS.filter((key) => offered.has(key)).map((key) => ({ kind: 'upsell', key })),
      ...[...offered]
        .map((key) => EXISTING_REF.exec(String(key)))
        .filter(Boolean)
        .map(([, kind, id, lineId]) => ({ kind, id: Number(id), ...(lineId ? { lineId: Number(lineId) } : {}) })),
    ],
    pluginSteps,
  };
}
