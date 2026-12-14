import { useMemo, useEffect } from 'react';
import useWelcomePack from '../../hooks/useWelcomePack';
import useComposedWelcomePack from '../../hooks/useComposedWelcomePack';
import { applyWelcomePack } from '../../utils/welcomePackApply';
import { storedCustomIdsByKey, adoptStoredCustomLines } from '../../utils/bookingFormHydration';
import { selectedOptionsPayload, customOptionsPayload, selectedResourcesPayload } from '../../utils/ficheQuoteBody';
import { withoutRowIds } from './reservationPageHelpers';

// Welcome pack lines, resource and custom-option setters, and the payload builders.
export function useFicheLines(ctx) {
  const {
    isBlankNewBooking, stayComposed, selectedProp, windowToday, form, composedDetail, composedGroups, propertyOptions,
    setForm, welcomePackOptOut, availableResources, lineIs, savedCustomKeysRef, setInitialSnapshot,
  } = ctx;

  // Welcome pack (specs/options/welcome-pack-auto-options.md). The server answers « what does the rate
  // already cover for THIS context » — own channel, party size, stay dates — and returns lines that
  // are safe to apply as-is; the effect below is the only thing the client decides: put them in,
  // take them back out. It is declared AFTER the grid reconcile above so that, on a date change,
  // the pack's single morning wins over the reconcile's « new day ⇒ pre-checked » rule.
  const singleWelcomePackLines = useWelcomePack({
    // A composed stay sells its options property by property (multi-property-stays rule 17): no pack of the lead alone.
    enabled: isBlankNewBooking && !stayComposed,
    propertyId: selectedProp || null,
    today: windowToday,
    platform: form.platform,
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
    adults: form.adults,
    children: form.children,
    teens: form.teens,
  });

  // Rule 17 — a multi fiche has the pack of each property, for the people placed there; a privatization has none.
  const composedWelcomePackLines = useComposedWelcomePack({
    enabled: isBlankNewBooking && stayComposed && composedDetail?.mode === 'multi',
    groups: composedGroups.map((g) => ({ propertyId: g.propertyId, adults: g.adults, children: g.children })),
    today: windowToday,
    platform: form.platform,
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
  });
  // A stay-wide article is bought for the whole stay: no property's pack pre-sells it (composed-stay-shared-options rule 3).
  const stayWideOptionIds = useMemo(() => new Set(propertyOptions.filter((o) => Number(o.stayWide || 0) === 1).map((o) => Number(o.id))), [propertyOptions]);
  const composedPackLines = useMemo(() => composedWelcomePackLines.filter((line) => !stayWideOptionIds.has(Number(line.optionId))), [composedWelcomePackLines, stayWideOptionIds]);
  const welcomePackLines = stayComposed ? composedPackLines : singleWelcomePackLines;

  useEffect(() => {
    if (!isBlankNewBooking) return;
    setForm((prev) => {
      const nextOptions = applyWelcomePack(prev.selectedOptions, welcomePackLines, {
        options: propertyOptions,
        excludedOptionIds: welcomePackOptOut,
        startDate: prev.startDate,
        endDate: prev.endDate,
        checkInTime: prev.checkInTime,
        checkOutTime: prev.checkOutTime,
      });
      return nextOptions === prev.selectedOptions ? prev : { ...prev, selectedOptions: nextOptions };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [welcomePackLines, propertyOptions, isBlankNewBooking, welcomePackOptOut]);

  const setResourceQuantity = (resourceId, quantity) => {
    setForm(prev => {
      const resource = availableResources.find(r => r.id === resourceId);
      const isPerHourResource = Boolean(resource?.isComplex) || resource?.priceType === 'per_hour';
      const maxAvailable = Math.max(0, Number(resource?.available || 0));
      const parsed = Number(quantity);
      const normalizedQty = Number.isNaN(parsed)
        ? 0
        : Math.max(0, isPerHourResource ? parsed : Math.min(maxAvailable, parsed));

      const exists = prev.selectedResources.find(sr => sr.resourceId === resourceId);
      let newResources = prev.selectedResources;

      if (normalizedQty <= 0) {
        newResources = prev.selectedResources.filter(sr => sr.resourceId !== resourceId);
      } else if (exists) {
        newResources = prev.selectedResources.map(sr =>
          sr.resourceId === resourceId
            ? { ...sr, quantity: normalizedQty }
            : sr
        );
      } else {
        newResources = [
          ...prev.selectedResources,
          {
            resourceId,
            quantity: normalizedQty,
            unitPrice: Number(resource?.price || 0),
            totalPrice: 0,
            offered: false,
          }
        ];
      }

      return { ...prev, selectedResources: newResources };
    });
  };

  const setResourceEnabled = (resourceId, enabled) => {
    const existing = form.selectedResources.find((sr) => sr.resourceId === resourceId);
    if (enabled) {
      setResourceQuantity(resourceId, Math.max(1, Number(existing?.quantity) || 1));
      return;
    }
    setResourceQuantity(resourceId, 0);
  };

  const setResourceOffered = (resourceId, offered) => {
    setForm((prev) => ({
      ...prev,
      selectedResources: (prev.selectedResources || []).map((sr) => (
        Number(sr.resourceId) === Number(resourceId)
          ? { ...sr, offered: Boolean(offered) }
          : sr
      )),
    }));
  };

  // Per-item routing toggles (spec force-item-to-complement.md). Each helper mutates the
  // line's `inComplement` flag — the engine then drops the line from the auto deposit/balance
  // split + routes it 100 % into the Complément entry.
  const setOptionInComplement = (optionId, inComplement, propertyId) => {
    setForm((prev) => ({
      ...prev,
      selectedOptions: (prev.selectedOptions || []).map((so) => (
        lineIs(so, optionId, propertyId)
          ? { ...so, inComplement: Boolean(inComplement) }
          : so
      )),
    }));
  };

  const setResourceInComplement = (resourceId, inComplement) => {
    setForm((prev) => ({
      ...prev,
      selectedResources: (prev.selectedResources || []).map((sr) => (
        Number(sr.resourceId) === Number(resourceId)
          ? { ...sr, inComplement: Boolean(inComplement) }
          : sr
      )),
    }));
  };

  // Hourly-scheduled resource sessions (specs/resources/resource-hourly-scheduling.md §3.2): the fiche editor
  // owns the [{date,start,end}] list; the server prices it from the time-banded grid.
  const setResourceSessions = (resourceId, sessions) => {
    setForm((prev) => {
      const list = Array.isArray(sessions) ? sessions : [];
      const exists = (prev.selectedResources || []).find((sr) => Number(sr.resourceId) === Number(resourceId));
      if (exists) {
        return {
          ...prev,
          selectedResources: prev.selectedResources.map((sr) => (
            Number(sr.resourceId) === Number(resourceId) ? { ...sr, sessions: list } : sr
          )),
        };
      }
      const resource = availableResources.find((r) => r.id === resourceId);
      return {
        ...prev,
        selectedResources: [
          ...(prev.selectedResources || []),
          { resourceId, quantity: 1, unitPrice: Number(resource?.price || 0), totalPrice: 0, offered: false, sessions: list },
        ],
      };
    });
  };

  // Auto-options (early check-in / late check-out / ...) aren't in `selectedOptions`, so their
  // routing-to-complément flag travels through a parallel array of optionIds. Toggling membership
  // here drives both the live recompute (via the snapshot dependency) and the persisted state
  // (the engine applies the override + the model writes `inComplement = 1` on the option row).
  const setAutoOptionInComplement = (optionId, inComplement) => {
    setForm((prev) => {
      const set = new Set((prev.autoOptionsInComplement || []).map(Number));
      if (inComplement) set.add(Number(optionId));
      else set.delete(Number(optionId));
      return { ...prev, autoOptionsInComplement: Array.from(set) };
    });
  };

  // Generic per-line toggle used by PricingSummary so the user can flip a line in/out of
  // Complément directly from the summary chip. The summary doesn't know whether a given
  // option is auto-typed → it passes the metadata via `kind`.
  const setOptionInComplementFromSummary = (optionId, isAuto, inComplement) => {
    if (isAuto) setAutoOptionInComplement(optionId, inComplement);
    else setOptionInComplement(optionId, inComplement);
  };

  const updateCustomOption = (customKey, changes) => {
    setForm((prev) => ({
      ...prev,
      customOptions: (prev.customOptions || []).map((line) => (
        line.customKey === customKey ? { ...line, ...changes } : line
      )),
    }));
  };
  const setCustomOptionInComplementFromSummary = (customKey, inComplement) => {
    updateCustomOption(customKey, { inComplement: Boolean(inComplement) });
  };

  const addCustomOption = () => {
    setForm((prev) => ({
      ...prev,
      customOptions: [
        ...(prev.customOptions || []),
        { customKey: `custom_${Date.now()}`, description: '', amount: 0, offered: false },
      ],
    }));
  };

  const removeCustomOption = (customKey) => {
    setForm((prev) => ({
      ...prev,
      customOptions: (prev.customOptions || []).filter((line) => line.customKey !== customKey),
    }));
  };

  // Payload builders thread `inComplement` (spec force-item-to-complement.md) to the server so
  // the engine routes the line correctly. They never send the captured contribs — those are
  // owned by the payment-flip code path; the server re-reads them from the DB-side snapshot.
  const buildSelectedOptionsPayload = () => selectedOptionsPayload(form, propertyOptions);
  const buildCustomOptionsPayload = () => customOptionsPayload(form.customOptions, savedCustomKeysRef.current);
  // Every save that stores the fiche's free lines and keeps it open (« Enregistrer » with an after-save action: PDF, « Accepté », payment
  // requests, a note, a ledger mark; a devis) passes here: the lines it sent are stored, the next save must not send them as new.
  const markCustomLinesSaved = (lines) => {
    for (const line of lines || []) savedCustomKeysRef.current.add(String(line.customKey));
  };
  // Rule 94 reading (loop t16 VS16-2) — the save rewrote the free lines (new row ids): the fiche kept open takes the ids its re-read answers,
  // on the lines it sent (by `customKey`, whatever was typed since), so a rename before the next save is found on its row as after a reload.
  const adoptStoredCustomIds = (sentLines, storedOptions) => {
    if (!storedCustomIdsByKey(sentLines, storedOptions)) return;
    setForm((prev) => ({ ...prev, customOptions: adoptStoredCustomLines(prev.customOptions, sentLines, storedOptions) }));
    // VS16-3 — the stored label a line takes is what the save wrote, not an edit: the clean baseline takes it too (as a reload's would).
    setInitialSnapshot((prevSnapshot) => {
      if (!prevSnapshot) return prevSnapshot;
      try {
        const snap = JSON.parse(prevSnapshot);
        if (!snap.form) return prevSnapshot;
        return JSON.stringify({ ...snap, form: { ...snap.form, customOptions: withoutRowIds(adoptStoredCustomLines(snap.form.customOptions, sentLines, storedOptions)) } });
      } catch { return prevSnapshot; }
    });
  };
  // ONE post-save sequence for every save that keeps the fiche open, a stay's and a devis's (loop t17 S17-1): the sent lines are marked
  // stored, the clean baseline becomes what was saved, THEN the stored ids and labels are adopted on the form and on that baseline. Returns
  // the adoption, which the caller runs once the stored lines are known (a devis's save answers them, a stay's re-read does).
  const settleSavedFiche = (savedSnapshot, sentLines) => {
    markCustomLinesSaved(sentLines);
    setInitialSnapshot(savedSnapshot);
    return (storedOptions) => adoptStoredCustomIds(sentLines, storedOptions);
  };
  const buildSelectedResourcesPayload = () => selectedResourcesPayload(form);

  return {
    buildSelectedOptionsPayload, buildCustomOptionsPayload, settleSavedFiche, setResourceEnabled, setResourceQuantity,
    addCustomOption, updateCustomOption, removeCustomOption, setOptionInComplement, setResourceInComplement,
    setAutoOptionInComplement, setResourceSessions, setResourceOffered, setOptionInComplementFromSummary,
    setCustomOptionInComplementFromSummary,
  };
}
