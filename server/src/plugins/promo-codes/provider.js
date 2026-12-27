/**
 * What the promo codes answer a seller (specs/site/promo-codes.md rules 5-9, 11, 19): `judge` prices a typed code on a purchase, `hold` takes the use inside the seller's
 * transaction, `confirm` / `release` settle it, `activeKinds` says which products a visitor may type a code for. A refusal is an answer, never an exception.
 */

const rules = require('./rules');

const TRIES_LIMIT = 10;
const TRIES_WINDOW_MS = 10 * 60 * 1000;

function createProvider({
  model, clock, declared, now = () => Date.now(),
}) {
  // Rule 11 — refused codes per visitor, in memory: a restart gives a visitor their tries back, which only ever costs the visitor's patience.
  const refused = new Map();
  const visitorKey = (visitor) => (visitor && visitor.ip ? String(visitor.ip) : null);
  const recent = (key) => {
    const kept = (refused.get(key) || []).filter((at) => now() - at < TRIES_WINDOW_MS);
    if (kept.length) refused.set(key, kept); else refused.delete(key);
    return kept;
  };
  const blocked = (visitor) => { const key = visitorKey(visitor); return key !== null && recent(key).length >= TRIES_LIMIT; };
  const noteRefusal = (visitor) => {
    const key = visitorKey(visitor);
    if (key !== null) refused.set(key, [...recent(key), now()]);
  };

  /** The items a seller offers for `kind` now, or null when no live seller declares it. */
  function liveItems(kind) {
    const target = declared().find((t) => t.kind === kind);
    if (!target) return null;
    try { return new Set(target.items().map((item) => Number(item.id))); } catch { return null; }
  }

  /** Rule 2 and the edge case « property deleted » — the targets of a code, a selection cut to the items that still exist; a kind left with nothing is lost. */
  function effectiveTargets(code) {
    return code.targets.map((t) => {
      if (t.items === 'all') return t;
      const live = liveItems(t.kind);
      return live ? { ...t, items: t.items.filter((id) => live.has(Number(id))) } : t;
    }).filter((t) => t.items === 'all' || t.items.length > 0);
  }

  /**
   * Rule 9 — the held uses whose transaction is gone (a quote lapsed or deleted, an order abandoned or lapsed, even while this plugin was off) are given back before the
   * codes are counted. Each seller says through its target's `stillHeld(ref)`; a seller that cannot say keeps the use held.
   */
  function reconcile(codeId = null) {
    const targets = new Map(declared().map((t) => [t.kind, t]));
    model.heldUses(codeId).forEach((use) => {
      const target = targets.get(use.kind);
      if (!target || typeof target.stillHeld !== 'function') return;
      let held = true;
      try { held = target.stillHeld(use.ref) !== false; } catch { held = true; }
      if (!held) model.release(use.ref);
    });
  }

  const covers = (code, kind, itemIds) => {
    const target = effectiveTargets(code).find((t) => t.kind === kind);
    if (!target) return false;
    return target.items === 'all' || (itemIds || []).every((id) => target.items.includes(Number(id)));
  };

  function refuse(reason, ctx, extra = {}) {
    noteRefusal(ctx.visitor);
    return { ok: false, ...rules.refusalOf(reason, { lang: ctx.lang, kind: ctx.kind, ...extra }) };
  }

  /** The code, judged now on `baseCents`. → `{ ok: true, row, answer }` | a refusal. */
  function evaluate(args) {
    const ctx = { kind: args.kind, lang: args.lang === 'en' ? 'en' : 'fr', visitor: args.visitor };
    if (blocked(args.visitor)) return { ok: false, ...rules.refusalOf('tries', ctx) };
    // A seller that knows its product takes no code (an amount voucher) says so: the sentence is the same as for a code that does not cover it.
    if (args.applicable === false) return refuse('product', ctx);
    const row = model.findByCode(rules.normaliseCode(args.code));
    if (!row) return refuse('unknown', ctx);
    reconcile(row.id);
    // Rule 9 — the use the buyer already holds on this very transaction (`ref`) is not counted against them: changing or resending a request keeps the code at its cap.
    const own = args.ref ? model.liveUse(args.ref) : null;
    const used = model.usedOf(row.id) - (own && own.codeId === row.id ? 1 : 0);
    const state = rules.stateOf(row, clock(), used);
    if (state === 'upcoming') return refuse('upcoming', ctx, { startsAt: row.startsAt });
    if (state === 'ended') return refuse('ended', ctx);
    if (state !== 'active') return refuse('unavailable', ctx);
    if (!covers(row, args.kind, args.itemIds)) return refuse('product', ctx);
    const discountCents = rules.discountOf(row, args.baseCents);
    // A purchase with nothing to discount (a zero base) is not one the code is for: a refusal the page can word, never an `ok` that takes nothing.
    if (!(discountCents > 0)) return refuse('product', ctx);
    return {
      ok: true,
      row,
      answer: {
        ok: true,
        code: row.code,
        mode: row.mode,
        value: row.value,
        discountCents,
        label: rules.labelOf(row),
        displayLabel: rules.displayLabelOf(row, ctx.lang),
      },
    };
  }

  const judge = (args) => {
    const judged = evaluate(args);
    return judged.ok ? judged.answer : judged;
  };

  /** Rule 9 — the use, held now; run it inside the seller's transaction. A discount of 0 € (a zero base) holds nothing and says so. */
  function hold(args) {
    const judged = evaluate(args);
    if (!judged.ok) return judged;
    model.addUse({
      codeId: judged.row.id, kind: args.kind, ref: args.ref, discountCents: judged.answer.discountCents, subject: args.subject || null,
    });
    return judged.answer;
  }

  /**
   * Rule 9 — the held use of `ref` becomes confirmed. A use that is no longer held (an order lapsed, then paid late) is counted again, as confirmed, from what the transaction
   * stored — `counted: { kind, code, discountCents }` — without judging the code again (rule 6: the transaction keeps its discount). → `'counted'`, or `'gone'` when the use
   * was given back and the code's limit is reached since (unpaid-quote spec rule 3): the seller then prices without the discount.
   */
  function confirm(ref, subject, counted) {
    const state = model.confirm(ref, subject);
    if (state || !counted) return state || undefined;
    const row = model.findByCode(rules.normaliseCode(counted.code));
    if (!row) return undefined;
    model.addUse({
      codeId: row.id, kind: counted.kind, ref, discountCents: counted.discountCents, subject: subject || null,
    });
    model.confirm(ref, subject);
    return 'counted';
  }
  const reclaim = (ref) => model.reclaim(ref) || undefined;
  const release = (ref) => { model.release(ref); };

  /** The kinds a visitor may type a code for now (rule 10): those an active code covers, a selection counting only the items that still exist. */
  function activeKinds() {
    reconcile();
    const at = clock();
    const kinds = new Set();
    model.activeCodes(`${at.today} ${at.nowTime}`).forEach((code) => effectiveTargets(code).forEach((t) => kinds.add(t.kind)));
    return [...kinds];
  }

  return {
    judge, hold, confirm, reclaim, release, activeKinds, effectiveTargets, reconcile,
  };
}

module.exports = { createProvider, TRIES_LIMIT, TRIES_WINDOW_MS };
