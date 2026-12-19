/**
 * The promo codes, as a seller asks for them (specs/site/promo-codes.md rule 19, SDK 2.78.0). A seller plugin (a stay, a gift voucher, a bath session) declares
 * what can be discounted with `ctx.promoTarget(...)` and calls the five functions below; the plugin that judges the codes declared `ctx.promoCodes(...)`.
 * Neither names the other. With no provider live — the plugin is off, or never installed — `judge` answers `{ none: true }` and the seller prices as it always did.
 *
 *   judge({ kind, itemIds, code, baseCents, visitor?, lang? })      → { ok: true, code, mode, value, discountCents, label, displayLabel } | { ok: false, status, code, message } | { none: true }
 *   hold({ kind, itemIds, code, baseCents, ref, subject?, … })      → the same, the use held inside the caller's transaction | { none: true }
 *   confirm(ref, subject?, counted?) / release(ref, reason)        the held use of `ref` was converted, issued or paid / was refused, deleted or lapsed; `counted: { kind, code, discountCents }`
 *                                                                   counts the use again when it was given back meanwhile (a payment that came after the lapse); confirm → 'counted' | 'gone'
 *   reclaim(ref)                                                    → 'held' | 'gone' | undefined: the quote is about to be paid after its use was given back; 'gone' = the code's limit is reached since
 *   targets()                                                       → ['lodging', …] the target kinds with at least one active code (the public catalogue's `promoCodeTargets`)
 *   declaredTargets()                                               → [{ kind, label, items() }] what the live sellers declared (the code form)
 *   unavailable(lang) / projectionOf(answer) / refusalOf(answer)    the words a seller answers its page with
 */

const { registry } = require('../../settings/ports/pluginHost');

const live = () => registry.all().filter((r) => registry.isLive(r.id));
const providerOf = () => (live().find((r) => r.promoCodes) || {}).promoCodes || null;

const NONE = Object.freeze({ none: true });

function declaredTargets() {
  return live().flatMap((r) => (r.promoTargets || []).map((t) => ({ ...t, pluginId: r.id })));
}

const judge = (args) => { const p = providerOf(); return p ? p.judge(args) : NONE; };
const hold = (args) => { const p = providerOf(); return p ? p.hold(args) : NONE; };

/** → `'counted'`, `'gone'` (the use was given back and the code's limit is reached since) or `undefined` (no use, or nobody judges the codes). */
function confirm(ref, subject, counted) {
  const p = providerOf();
  return p ? p.confirm(ref, subject, counted) : undefined;
}

/**
 * A quote about to be paid asks for the use it held back: `'held'` (still held, or taken again), `'gone'` (the code's limit is reached since: the seller prices without the discount)
 * or `undefined` (no use, or nobody judges the codes, or a provider that cannot say).
 */
function reclaim(ref) {
  const p = providerOf();
  return p && typeof p.reclaim === 'function' ? p.reclaim(ref) : undefined;
}

function release(ref, reason) {
  const p = providerOf();
  if (p) p.release(ref, reason);
}

function targets() {
  const p = providerOf();
  if (!p) return [];
  const declared = new Set(declaredTargets().map((t) => t.kind));
  return p.activeKinds().filter((kind) => declared.has(kind));
}

/** The refusal of a code typed while nobody judges the codes any more (a page left open after the plugin went off). */
function unavailable(lang = 'fr') {
  return {
    ok: false, status: 422, code: 'PROMO_UNAVAILABLE', message: lang === 'en' ? 'This code is no longer available.' : 'Ce code n’est plus disponible.',
  };
}

/** What a seller says of a typed code: `{ code, label, discountCents }` for the page's recap line, or null. */
const projectionOf = (answer) => (answer && answer.ok ? { code: answer.code, label: answer.displayLabel, discountCents: answer.discountCents } : null);

/** What a seller says of a refused code: `{ code, message }`, or null. */
const refusalOf = (answer) => (answer && answer.ok === false ? { code: answer.code, message: answer.message } : null);

module.exports = {
  judge, hold, confirm, reclaim, release, targets, declaredTargets, unavailable, projectionOf, refusalOf,
};
