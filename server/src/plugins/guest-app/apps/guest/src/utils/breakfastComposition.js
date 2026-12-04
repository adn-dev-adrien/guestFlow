/**
 * The composition steppers of the breakfast sheet (specs/sas/arrival-sas-rework.md rule 26): the groups, and the clamp that keeps each at N or below.
 * Only what the stepper needs to disable a « + »: the server refuses a group above N all the same (`BREAKFAST_COMPOSITION_INVALID`).
 */

export const GROUPS = [
  // Milk is one of the drinks, one per person with the others, as the arrival SAS counts it (amended 2026-12-05).
  { key: 'drinks', label: 'bk.drinks', items: ['coffee', 'tea', 'chocolate', 'milk'] },
  { key: 'food', label: 'bk.food', items: ['pastries', 'cereals'] },
];

export const usedIn = (comp, group) => group.items.reduce((sum, key) => sum + (Number(comp[key]) || 0), 0);

/** Viennoiseries preset to N (Q8); nothing else is chosen for the guest. */
export const defaultComposition = (count) => ({
  coffee: 0, tea: 0, chocolate: 0, milk: 0, pastries: count, cereals: 0, note: '',
});

/** N changed from `before` to `count`: every group above it is lowered to it (last item first); the viennoiseries that were at N follow it. */
export function clampComposition(comp, count, before) {
  const next = { ...comp };
  GROUPS.forEach((group) => {
    let over = usedIn(next, group) - count;
    [...group.items].reverse().forEach((key) => {
      const cut = Math.min(next[key], Math.max(0, over));
      next[key] -= cut;
      over -= cut;
    });
  });
  if (count > before && comp.pastries === before && comp.cereals === 0) next.pastries = count;
  return next;
}
