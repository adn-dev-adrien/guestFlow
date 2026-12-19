/**
 * The promo codes, their targets and their uses (specs/site/promo-codes.md rules 1-4, 9, 16). Every function is synchronous; `hold` is meant to run
 * inside the seller's own transaction, so the cap check and the insert cannot be split by another visitor.
 */

const iso = (date) => (date instanceof Date ? date.toISOString() : date);
const parse = (raw) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };

function create(db, { now = () => new Date() } = {}) {
  const targetsOf = (codeId) => {
    const rows = db.prepare('SELECT kind, itemId FROM promo_code_targets WHERE codeId = ? ORDER BY id').all(codeId);
    const byKind = new Map();
    rows.forEach((row) => {
      if (!byKind.has(row.kind)) byKind.set(row.kind, row.itemId === null ? 'all' : []);
      if (row.itemId !== null && byKind.get(row.kind) !== 'all') byKind.get(row.kind).push(row.itemId);
    });
    return [...byKind.entries()].map(([kind, items]) => ({ kind, items }));
  };

  const withTargets = (row) => (row ? { ...row, targets: targetsOf(row.id) } : null);

  const find = (id) => withTargets(db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(Number(id)));
  const findByCode = (code) => withTargets(db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(String(code)));
  const list = () => db.prepare('SELECT * FROM promo_codes ORDER BY endsAt DESC, id DESC').all().map(withTargets);

  /** Held + confirmed uses (decision A2): what the counter shows and what `maxUses` caps. */
  const usedOf = (codeId) => db.prepare("SELECT COUNT(*) AS n FROM promo_code_uses WHERE codeId = ? AND state != 'released'").get(Number(codeId)).n;
  const stats = (codeId) => db.prepare(`SELECT COUNT(*) AS used, COALESCE(SUM(discountCents), 0) AS discountCents FROM promo_code_uses WHERE codeId = ? AND state != 'released'`)
    .get(Number(codeId));
  /** Every use ever taken, released ones included: a code with a trace is never deleted (rule 4). */
  const everUsed = (codeId) => db.prepare('SELECT COUNT(*) AS n FROM promo_code_uses WHERE codeId = ?').get(Number(codeId)).n > 0;

  function writeTargets(codeId, targets) {
    db.prepare('DELETE FROM promo_code_targets WHERE codeId = ?').run(codeId);
    const insert = db.prepare('INSERT INTO promo_code_targets (codeId, kind, itemId) VALUES (?, ?, ?)');
    targets.forEach((t) => {
      if (t.items === 'all') insert.run(codeId, t.kind, null);
      else t.items.forEach((id) => insert.run(codeId, t.kind, Number(id)));
    });
  }

  const insert = (value) => db.transaction(() => {
    const { lastInsertRowid } = db.prepare('INSERT INTO promo_codes (code, mode, value, startsAt, endsAt, maxUses, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(value.code, value.mode, value.value, value.startsAt, value.endsAt, value.maxUses, value.note);
    writeTargets(Number(lastInsertRowid), value.targets);
    return Number(lastInsertRowid);
  })();

  const update = (id, value) => db.transaction(() => {
    db.prepare('UPDATE promo_codes SET code = ?, mode = ?, value = ?, startsAt = ?, endsAt = ?, maxUses = ?, note = ? WHERE id = ?')
      .run(value.code, value.mode, value.value, value.startsAt, value.endsAt, value.maxUses, value.note, Number(id));
    writeTargets(Number(id), value.targets);
  })();

  const setDisabled = (id, disabled) => db.prepare('UPDATE promo_codes SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, Number(id));
  const remove = (id) => db.prepare('DELETE FROM promo_codes WHERE id = ?').run(Number(id)).changes > 0;

  /** Rule 9 — a use held for `ref`. → the use id. */
  function addUse({
    codeId, kind, ref, discountCents, subject = null,
  }) {
    const { lastInsertRowid } = db.prepare("INSERT INTO promo_code_uses (codeId, kind, ref, discountCents, state, subject, at) VALUES (?, ?, ?, ?, 'held', ?, ?)")
      .run(Number(codeId), kind, String(ref), Math.round(discountCents), subject ? JSON.stringify(subject) : null, iso(now()));
    return Number(lastInsertRowid);
  }

  const liveUse = (ref) => db.prepare("SELECT * FROM promo_code_uses WHERE ref = ? AND state != 'released'").get(String(ref)) || null;

  /** The uses still held, of one code or of all: what `reconcile` asks each seller about. */
  const heldUses = (codeId = null) => (codeId === null
    ? db.prepare("SELECT id, codeId, kind, ref, at FROM promo_code_uses WHERE state = 'held'").all()
    : db.prepare("SELECT id, codeId, kind, ref, at FROM promo_code_uses WHERE state = 'held' AND codeId = ?").all(Number(codeId)));

  /**
   * → `'counted'` when the use of `ref` is now confirmed (a confirmed one stays so), `'gone'` when it was given back and the code's `maxUses` is reached since, `null` for a ref with no use.
   * A use given back meanwhile — a quote lapsed, then converted; an order abandoned, then paid — is counted again from its own row, with the code and discount it was taken with,
   * while the limit allows it: a code never serves more than `maxUses`. `subject` completes what the use says of what was bought.
   */
  const confirm = (ref, subject = null) => db.transaction(() => {
    const live = liveUse(ref);
    const use = live || db.prepare("SELECT * FROM promo_code_uses WHERE ref = ? AND state = 'released' ORDER BY id DESC LIMIT 1").get(String(ref)) || null;
    if (!use) return null;
    if (!live) {
      const code = db.prepare('SELECT maxUses FROM promo_codes WHERE id = ?').get(use.codeId);
      if (code && code.maxUses !== null && usedOf(use.codeId) >= code.maxUses) return 'gone';
    }
    const merged = subject ? { ...(parse(use.subject) || {}), ...subject } : parse(use.subject);
    db.prepare("UPDATE promo_code_uses SET state = 'confirmed', subject = ?, settledAt = ? WHERE id = ?").run(merged ? JSON.stringify(merged) : null, iso(now()), use.id);
    return 'counted';
  })();

  /** → whether a held use of `ref` was given back; a confirmed use is never released. */
  const release = (ref) => db.prepare("UPDATE promo_code_uses SET state = 'released', settledAt = ? WHERE ref = ? AND state = 'held'").run(iso(now()), String(ref)).changes > 0;

  /**
   * Unpaid-quote spec rule 3 — a quote about to be paid asks for its use back: `'held'` when it is held or confirmed, or given back and taken again (the use is held from now, so the
   * 72 h start again), `'gone'` when the code's `maxUses` is reached since, null for a ref with no use. A code never serves more than `maxUses`.
   */
  const reclaim = (ref) => db.transaction(() => {
    if (liveUse(ref)) return 'held';
    const use = db.prepare("SELECT * FROM promo_code_uses WHERE ref = ? AND state = 'released' ORDER BY id DESC LIMIT 1").get(String(ref)) || null;
    if (!use) return null;
    const code = db.prepare('SELECT maxUses FROM promo_codes WHERE id = ?').get(use.codeId);
    if (!code) return 'gone';
    if (code.maxUses !== null && usedOf(use.codeId) >= code.maxUses) return 'gone';
    db.prepare("UPDATE promo_code_uses SET state = 'held', at = ?, settledAt = NULL, releasedBy = NULL WHERE id = ?").run(iso(now()), use.id);
    return 'held';
  })();

  /** The operator gives back one held use (rule 2 of the unpaid-quote spec): `by` is who did it. → whether it was still held. */
  const releaseUse = (useId, by) => db.prepare("UPDATE promo_code_uses SET state = 'released', settledAt = ?, releasedBy = ? WHERE id = ? AND state = 'held'")
    .run(iso(now()), String(by), Number(useId)).changes > 0;

  const usesOf = (codeId) => db.prepare('SELECT * FROM promo_code_uses WHERE codeId = ? ORDER BY id DESC').all(Number(codeId))
    .map((row) => ({ ...row, subject: parse(row.subject) }));

  /** The target kinds the codes active at `at` (`YYYY-MM-DD HH:MM`) are good for, selections included. */
  const activeCodes = (at) => db.prepare("SELECT * FROM promo_codes WHERE disabled = 0 AND startsAt <= ? AND endsAt > ?").all(at, at)
    .filter((row) => row.maxUses === null || usedOf(row.id) < row.maxUses).map(withTargets);

  return {
    find, findByCode, list, insert, update, setDisabled, remove, addUse, liveUse, heldUses, confirm, reclaim, release, releaseUse, usesOf, usedOf, stats, everUsed, activeCodes,
  };
}

module.exports = { create };
