/**
 * useComposedOptionDefaults — the pre-selection of each property group of a composed fiche (specs/reservations/multi-property-stays.md rule 17).
 *
 * The server answers, with the quote, one group per property included, each with the `defaults` it starts with (`optionGroups[].defaults`: its own
 * defaults in multi, only its cleaning in a privatization). A group's defaults are applied WHEN THE GROUP APPEARS — a new fiche, a ticked property,
 * another mode — and only then: the lead's defaults are never used, and the options of a stored fiche stay as stored (its first groups are read, not
 * applied). A group that goes away is forgotten, so ticking the property again starts it afresh. Each line is tagged with its `propertyId` and carries its
 * own `offered`: a default « offered » (« Comprise ») is offered on that property's line only — « offered » belongs to a line (property, option), never to the page.
 *
 *   composed          the fiche is a composed stay
 *   groups            `quote.composition.optionGroups`: [{ propertyId, defaults: [{ optionId, quantity, offered }] }]
 *   stayDefaults      `quote.composedStayOptions.defaultOptionIds` (composed-stay-shared-options rule 8): the articles bought for the whole stay that an included property's defaults pre-select;
 *                     applied once, as lines for the whole stay (never offered)
 *   mode              the composition's mode ('multi' | 'privatization'); another mode is another set of groups
 *   leadId            the server's lead property (the owner of a line that names none)
 *   freezeFirstGroups the first groups read are those of a stored fiche: marked as applied, not applied
 *   resetKey          a value that changes with the fiche (its route): the hook starts over
 *   setForm           the page's form setter
 *
 * Returns `{ reset() }` — forget what was applied (the operator picked another composition: its groups start afresh).
 */
import { useCallback, useEffect, useRef } from 'react';

export default function useComposedOptionDefaults({
  composed, groups, stayDefaults = [], mode, leadId, freezeFirstGroups, resetKey, setForm,
}) {
  const seededRef = useRef(new Set());
  const initRef = useRef(false);
  const groupsKey = [...groups.map((g) => g.propertyId), 'stay', ...stayDefaults].join(',');
  // One seed per stay-wide article: one a property added later pre-selects is seeded then, even though the stay already had others (rule 8).
  const stayGroups = stayDefaults.map((optionId) => ({ propertyId: `stay:${optionId}`, stay: true, defaults: [{ optionId, quantity: 1, offered: false }] }));

  useEffect(() => { seededRef.current = new Set(); initRef.current = false; }, [resetKey]);

  useEffect(() => {
    if (!composed) { seededRef.current = new Set(); return; }
    if (groups.length === 0) return;
    const keyOf = (g) => `${mode}:${g.propertyId}`;
    const everyGroup = [...groups, ...stayGroups];
    const present = new Set(everyGroup.map(keyOf));
    seededRef.current = new Set([...seededRef.current].filter((key) => present.has(key)));
    const first = !initRef.current;
    initRef.current = true;
    if (first && freezeFirstGroups) {
      everyGroup.forEach((g) => seededRef.current.add(keyOf(g)));
      return;
    }
    const fresh = everyGroup.filter((g) => !seededRef.current.has(keyOf(g)));
    if (fresh.length === 0) return;
    fresh.forEach((g) => seededRef.current.add(keyOf(g)));
    const lines = fresh.flatMap((g) => (g.defaults || []).map((d) => (g.stay
      ? { optionId: Number(d.optionId), quantity: Math.max(1, Number(d.quantity) || 1), totalPrice: 0, stayWide: true }
      : { optionId: Number(d.optionId), quantity: Math.max(1, Number(d.quantity) || 1), totalPrice: 0, propertyId: Number(g.propertyId), offered: Boolean(d.offered) })));
    if (lines.length === 0) return;
    setForm((prev) => {
      const missing = lines.filter((line) => !(prev.selectedOptions || []).some((so) => Number(so.optionId) === line.optionId
        && (line.stayWide ? Boolean(so.stayWide) : (!so.stayWide && Number(so.propertyId ?? leadId) === line.propertyId))));
      return missing.length ? { ...prev, selectedOptions: [...(prev.selectedOptions || []), ...missing] } : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupsKey, composed, mode]);

  const reset = useCallback(() => { seededRef.current = new Set(); }, []);
  return { reset };
}
