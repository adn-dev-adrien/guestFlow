/**
 * The optional `promoCode` of the public quote and booking request (specs/site/promo-codes.md rules 5-8, 12, SDK 2.78.0). This plugin knows nothing of the codes: it asks the core
 * module `promoCodes` to judge the typed code on the stay's discountable base, and fills the stay's own discount line (`stayDiscountMode/Value/Label`) with the answer — the same
 * base, VAT split, tourist-tax effect, PDF line and accounting as the operator's discount (devis-discount-line.md). Priced here and held by nothing: the request holds.
 */

const sdk = require('../sdk');

const promoCodes = sdk.coreModule('promoCodes');
const { tokensMatch } = sdk.coreModule('publicDevisToken');

const KIND = 'lodging';
const MAX_TYPED = 60;

/** The request's `promoCode`: the typed text, or null when absent, empty or not text (a number or an object is no code). */
function read(body) {
  const typed = body && body.promoCode;
  if (typeof typed !== 'string') return null;
  const code = typed.trim();
  return code ? code.slice(0, MAX_TYPED) : null;
}

/**
 * → the stay discount a judged answer asks of the engine: a percentage as typed, an amount already capped at the base (rule 8). An amount that takes the whole base
 * is kept as 100 %: the stay stays free when the operator later edits the fiche, where a stored amount above a smaller base would be refused.
 */
const discountOf = (answer, baseCents = null) => {
  if (answer.mode === 'percent') return { mode: 'percent', value: answer.value, label: answer.label };
  if (baseCents !== null && answer.discountCents >= baseCents) return { mode: 'percent', value: 100, label: answer.label };
  return { mode: 'amount', value: answer.discountCents / 100, label: answer.label };
};

/**
 * The code, judged on this stay now. `ref` (`lodging:<id>`) the devis whose own held use is not counted against its holder; `engineInput` is the validated stay (with the insurance price a plugin set, when there is one); `buildEngineQuote` the engine.
 * → `{ none: true }` (no code typed, or a base with nothing to discount), `{ answer }` (judged: `ok` or a refusal), or `{ answer, stayDiscount }` with the discount line to price with.
 */
function judge({
  code, engineInput, buildEngineQuote, visitor, lang, ref,
}) {
  if (!code) return { none: true };
  // The discountable base is the engine's own (rule 2 of the discount line): read from a probe that discounts everything.
  const probe = buildEngineQuote({ ...engineInput, stayDiscount: { mode: 'percent', value: 100 } });
  const baseCents = probe && probe.stayDiscount ? Math.round(Number(probe.stayDiscount.base) * 100) : 0;
  const answer = promoCodes.judge({
    kind: KIND, itemIds: [engineInput.propertyId], code, baseCents, visitor, lang, ref,
  });
  if (answer.none) return { answer: promoCodes.unavailable(lang) };
  if (!answer.ok || !(answer.discountCents > 0)) return { answer };
  return { answer, stayDiscount: discountOf(answer, baseCents), baseCents };
}

/** Rule 9 — whether the devis behind `lodging:<id>` still holds its use: only a quote that is gone gives it back (an unpaid quote keeps it, the operator may release it by hand). */
function stillHeld(db, ref) {
  return Boolean(db.prepare('SELECT 1 FROM read_reservations WHERE id = ?').get(Number(String(ref).replace(/^lodging:/, ''))));
}

/** Rule 9 — `lodging:<id>` of the open website quote the quote request's `publicToken` opens, or undefined: its holder is not refused its own use of a code at its cap. */
function ownRefOf(db, token) {
  if (typeof token !== 'string' || !token) return undefined;
  const row = db.prepare("SELECT id, publicToken FROM read_reservations WHERE kind = 'devis' AND requestOrigin = 'public' AND publicToken = ?").get(token);
  return row && tokensMatch(row.publicToken, token) ? `lodging:${row.id}` : undefined;
}

/** The page's block: `promo` on a code that applies, `promoRefusal` on one that does not. */
function projection(judged) {
  if (!judged.answer) return {};
  const promo = promoCodes.projectionOf(judged.answer);
  const refusal = promoCodes.refusalOf(judged.answer);
  return { ...(promo ? { promo } : {}), ...(refusal ? { promoRefusal: refusal } : {}) };
}

module.exports = {
  KIND, read, judge, projection, discountOf, stillHeld, ownRefOf,
};
