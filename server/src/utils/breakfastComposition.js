/**
 * The breakfast composition a stay carries, whoever enters it — the arrival SAS or the guest in Mon séjour
 * (specs/sas/arrival-sas-rework.md rules 26-28). Pure.
 *
 * With N breakfasts ordered, at most one of each per person, per group:
 *   drinks   café + thé + chocolat chaud  ≤ N
 *   food     viennoiseries + céréales     ≤ N   (viennoiseries preset to N)
 *   milk     lait                         ≤ N
 * The bread is never asked: N × ½ baguette (specs/sas/sas-breakfast-bread-and-push.md rule 3).
 *
 *   readComposition(raw)            → the counts as whole numbers ≥ 0 and the trimmed note, or null when the shape is not an object of counts
 *   compositionError(composition, count) → `null`, or why it is refused (`BREAKFAST_COMPOSITION_INVALID`, 422)
 *   defaultsFor(count)              → `{ pastries: N, cereals: 0, bread: N × ½ }` — what a never-composed stay opens with
 *   breadFor(count)                 → N × ½
 */

const COUNTS = Object.freeze(['coffee', 'tea', 'chocolate', 'milk', 'pastries', 'cereals']);
const GROUPS = Object.freeze({ drinks: ['coffee', 'tea', 'chocolate'], food: ['pastries', 'cereals'], milk: ['milk'] });
const NOTE_MAX = 280;

const breadFor = (count) => Math.max(0, Number(count) || 0) * 0.5;
const defaultsFor = (count) => ({ pastries: Math.max(0, Number(count) || 0), cereals: 0, bread: breadFor(count) });

function readComposition(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (Object.keys(raw).some((k) => ![...COUNTS, 'note'].includes(k))) return null;
  const out = {};
  for (const key of COUNTS) {
    const value = raw[key] === undefined ? 0 : raw[key];
    if (!Number.isInteger(value) || value < 0 || value > 999) return null;
    out[key] = value;
  }
  if (raw.note !== undefined && raw.note !== null && typeof raw.note !== 'string') return null;
  const note = String(raw.note || '').trim();
  if (note.length > NOTE_MAX) return null;
  return { ...out, note };
}

function compositionError(composition, count) {
  if (!composition) return 'La composition du petit déjeuner est invalide.';
  const n = Math.max(0, Number(count) || 0);
  for (const [group, keys] of Object.entries(GROUPS)) {
    if (keys.reduce((sum, key) => sum + composition[key], 0) > n) {
      return `Au plus ${n} par personne : ${group === 'drinks' ? 'boissons chaudes' : group === 'food' ? 'viennoiseries ou céréales' : 'laits'}.`;
    }
  }
  return null;
}

module.exports = {
  COUNTS, GROUPS, NOTE_MAX, readComposition, compositionError, defaultsFor, breadFor,
};
