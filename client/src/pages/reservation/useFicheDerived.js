import { useEffect, useMemo, useRef, useCallback } from 'react';
import useDepartureFromMinNights from '../../hooks/useDepartureFromMinNights';
import usePlatforms from '../../hooks/usePlatforms';
import { catalogueApi } from '../../services/catalogueApi';
import { applyQuoteToBaseline, applyQuoteToForm as applyQuoteToFormPure } from '../../utils/applyQuoteToForm';
import { stayCompositionOf } from '../../utils/stayComposition';
import { toWireOccurrences as toWireCardOccurrences } from '../../utils/cardOccurrences';
import { EMPTY_GROUPS, PREFILLED_DEVIS_BASELINE, addDays, diffDays, withPartyGesture, withoutRowIds, withoutTypedAtTags } from './reservationPageHelpers';

// The form's derived flags, pricing signature, dirty tracking and the date handlers of the mini calendar.
export function useFicheDerived(ctx) {
  const {
    form, setPropertyOptionDefaults, shownQuote, rereading, rereadFailed, switchingProperty, panelWriting, saving,
    pluginDrafts, pricingQuote, heldQuote, selectedProp, pendingClient, touristTaxRefreshRequested,
    setTouristTaxRefreshRequested, editingReservationId, propertyOptions, offeredOptionIds, loading, loadedSnapshot,
    setLoadedSnapshot, initialSnapshot, isBlankNewBooking, editingDevisId, prefillDevis, isIcalImportedBlankPrice,
    lastQuoteAskedLinesRef, setInitialSnapshot, downSm, downMd, downLg, devisValidity, initialPricingContextRef,
    useCurrentPricing, setMiniCalendarStart, properties, setForm, selectedProperty, reservationId,
    existingReservationLocked, pastUnlocked, miniStripDateChangeRef, miniSelectionAnchor, setMiniSelectionAnchor,
    arrivalEditRangeRef, manualDateInputChangeRef, miniCenteredOnceRef, setMinNightsState,
  } = ctx;

  // §3.7 — keep the defaults cache in sync with the form's current property. This covers the
  // EDIT-existing-reservation path: we don't auto-merge defaults on edit (rule 30), but the
  // cache must be populated so that when the operator manually toggles an option back on, the
  // setOptionQuantity logic can apply the offered flag per the property's contract.
  // **Declared AFTER `form`** to avoid a TDZ crash in the minified prod bundle that fired on
  // the first render before the `form` useState had initialised.
  useEffect(() => {
    const propId = Number(form.propertyId);
    if (!propId) {
      setPropertyOptionDefaults([]);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await catalogueApi.getPropertyOptionDefaults(propId);
        if (!cancelled) setPropertyOptionDefaults(Array.isArray(data) ? data : []);
      } catch (_) {
        if (!cancelled) setPropertyOptionDefaults([]);
      }
    })();
    return () => { cancelled = true; };
  }, [form.propertyId]);

  // specs/sas/force-extras-complement-on-platform.md §3 rule 4: non-direct platforms route every
  // extras line to the Complément. Used below to project the pricing engine's preview before
  // the server enforces the same rule on save — see the `quoteInput` useMemo.
  // Dynamic platform list (built-ins ∪ DB platforms, incl. iCal-added). specs/platforms/ical-platforms-in-dropdowns.md.
  const platforms = usePlatforms();
  // Guard against an out-of-range <Select> value: a just-saved reservation whose platform isn't
  // (yet) in the list still renders its own value.
  const platformOptions = form.platform && !platforms.includes(form.platform)
    ? [...platforms, form.platform]
    : platforms;
  // specs/plugins/plugins-phase-p-productisation.md rule 45 — whether the stay is a platform SALE is the
  // server's answer (a channel « Compté comme vente directe » is not one); before its first quote
  // comes back, any named channel reads as a platform so the panels do not flicker.
  const isPlatformReservation = shownQuote
    ? Boolean(shownQuote.platformSale)
    : Boolean(form.platform) && String(form.platform).toLowerCase() !== 'direct';
  // A cancelled stay is read-only (specs/payments/payment-schedule-and-cancellation.md §3.5 rule 25): the
  // server refuses every write on it, so the fiche must not offer any.
  const isCancelledReservation = Boolean(form.cancelledAt);
  const isSupersededReservation = form.kind === 'superseded';
  // A cancelled stay and a duplicate set aside are history: the fiche only shows them (the server answers 409).
  const isClosedFiche = isCancelledReservation || isSupersededReservation;
  // Rule 101 — a closed fiche and a fiche being re-read after a sale take no input. The fieldset disables the native
  // fields; an MUI Select is a div, so the sections read this flag for their selects too.
  // Rule 101 (reading 2026-11-17, loop t14 UI14-1) — the one flag every save, and every bar action that saves first, reads:
  // the save refuses while it is set, so those actions are disabled rather than doing nothing.
  // Rule 101 (reading 2026-11-17, loop t16 UI16-1) — ONE state « this fiche is not the server's, or is being written »: the re-read
  // in flight or failed, a panel write before its re-read, a save in flight, a logement switch. Every write path reads it: the
  // fieldset (disabled + inert), the bar and its overflow menu, the pricing summary's toggles, the leave dialog and the save itself.
  const saveBlocked = rereading || rereadFailed || switchingProperty || panelWriting || saving;
  const formReadOnly = isClosedFiche || saveBlocked;
  // `typedAtParty` / `typedAtNights` only say what a number was typed against during this edit: they
  // are not a change of their own (specs/options/non-card-option-served-persons.md rule 23). A client typed for a stay not
  // saved yet lives outside the form and is an edit too (specs/design-system/ui-review-2026-10-19-operations.md rule 40, R24-1).
  const stayComposition = stayCompositionOf(pluginDrafts);
  // The composition the fiche shows its stay by: the plugin's draft, or the server's quote of a stored one.
  const stayComposed = Boolean(stayComposition || (pricingQuote || heldQuote)?.composition);
  // The plugin's detail of the quote: its option groups, one per property included, the largest first — the first is the server's lead (rule 22).
  const composedDetail = (pricingQuote || heldQuote)?.composition || null;
  const composedGroups = stayComposed && composedDetail && Array.isArray(composedDetail.optionGroups) ? composedDetail.optionGroups : EMPTY_GROUPS;
  const composedLeadId = composedGroups.length ? Number(composedGroups[0].propertyId) : null;
  // composed-stay-shared-options rules 3-8 — the stay-wide catalogue the quote answers, already priced: the « Options du séjour » card renders it as it comes.
  const composedStayCatalogue = stayComposed ? (pricingQuote || heldQuote)?.composedStayOptions || null : null;
  const composedGroupsKey = composedGroups.map((g) => g.propertyId).join(',');
  const composedDefaultOf = (propertyId, optionId) => {
    const group = composedGroups.find((g) => Number(g.propertyId) === Number(propertyId));
    const found = group && (group.defaults || []).find((d) => Number(d.optionId) === Number(optionId));
    return found ? { offered: Boolean(found.offered) } : null;
  };
  const formSnapshot = useMemo(() => JSON.stringify({
    selectedProp: selectedProp ? Number(selectedProp) : null,
    // A free line's row id is its identity, never an edit: the save that keeps the fiche open hands the form the ids it wrote (VS16-2).
    form: { ...form, selectedOptions: withoutTypedAtTags(form.selectedOptions), customOptions: withoutRowIds(form.customOptions) },
    pendingClient,
    pluginDrafts,
  }), [selectedProp, form, pendingClient, pluginDrafts]);
  // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rules 10-12 — the freeze is the SERVER's
  // decision (has the instalment carrying the tax been collected? has the line been declared?), so the
  // page no longer derives it from the dates. It only ever asks for the opposite, through
  // « Recalculer la taxe de séjour », and reads back what the engine did in `quote.touristTaxFrozen`.
  const refreshTouristTax = touristTaxRefreshRequested;
  const isTouristTaxFrozen = Boolean(shownQuote?.touristTaxFrozen);
  // Reset the manual refresh when switching to another reservation (the frozen value is re-loaded).
  useEffect(() => { setTouristTaxRefreshRequested(false); }, [editingReservationId]);

  const pricingQuoteSignature = useMemo(() => JSON.stringify({
    propertyId: selectedProp ? Number(selectedProp) : null,
    refreshTouristTax,
    stayComposition,
    startDate: form.startDate,
    endDate: form.endDate,
    checkInTime: form.checkInTime,
    checkOutTime: form.checkOutTime,
    adults: Number(form.adults || 0),
    children: Number(form.children || 0),
    teens: Number(form.teens || 0),
    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 16 — a baby is not a paying guest, but it
    // IS an occupant, and the tourist tax divides the night by the occupants. Missing here, the live
    // preview divided by one head too few and announced a tax the save then contradicted.
    babies: Number(form.babies || 0),
    // specs/options/baby-bed-supplement.md — the cot count is a PRICING input (5 € per cot for the stay), so
    // the live quote must re-fire on it like it does on the guest counts.
    babyBeds: Number(form.babyBeds || 0),
    extraGuestSurchargeOffered: Boolean(form.extraGuestSurchargeOffered),
    discountPercent: Number(form.discountPercent || 0),
    discountTarget: form.discountTarget,
    stayDiscountMode: form.stayDiscountMode,
    stayDiscountValue: form.stayDiscountValue,
    stayDiscountLabel: form.stayDiscountLabel,
    customPrice: form.customPrice === '' ? '' : Number(form.customPrice),
    quoteInstallmentsOffered: form.quoteInstallmentsOffered ?? null,
    quoteInstallmentsCount: form.quoteInstallmentsCount ?? null,
    // specs/platforms/platform-commission-line.md — recompute when the platform commission changes (it drives the
    // « net perçu » line + the solde).
    platformCommissionAmount: form.platformCommissionAmount === '' ? '' : Number(form.platformCommissionAmount),
    acompteCommissionAmount: form.acompteCommissionAmount === '' ? '' : Number(form.acompteCommissionAmount),
    // specs/platforms/platform-payment-entry.md — the brut pins the total séjour (recompute when it changes).
    platformGrossAmount: form.platformGrossAmount === '' ? '' : Number(form.platformGrossAmount),
    platformTouristTaxAmount: form.platformTouristTaxAmount === '' ? '' : Number(form.platformTouristTaxAmount),
    platformOptionsAmount: form.platformOptionsAmount === '' ? '' : Number(form.platformOptionsAmount),
    depositPaid: Boolean(form.depositPaid),
    balancePaid: Boolean(form.balancePaid),
    complementPaid: Boolean(form.complementPaid),
    depositAmount: form.depositPaid ? Number(form.depositAmount || 0) : null,
    balanceAmount: form.depositPaid && form.balancePaid ? Number(form.balanceAmount || 0) : null,
    complementAmount: form.complementPaid ? Number(form.complementAmount || 0) : null,
    // Manual deposit override (specs/payments/editable-deposit-amount.md): '' → null = automatic.
    depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
    // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and
    // every save, so the preview, the fiche total and the stored amount can never disagree.
    complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
    complementTypedAmount: form.complementTypedAmount ?? null,
    // specs/sas/offer-whole-complement.md §4.3 — the gap lines the form offers and the added people it takes off: intent only, the server prices and restores.
    complementOfferedGaps: form.complementOfferedGaps || [],
    removeAddedGuests: Boolean(form.removeAddedGuests),
    ...(form.endOfStayOfferedLines ? { endOfStayOfferedLines: form.endOfStayOfferedLines } : {}),
    depositDisabled: Boolean(form.depositDisabled),
    // specs/sas/force-extras-complement-on-platform.md §3 rule 4: on non-direct platforms, every
    // extras line is routed to the Complément server-side at save. We mirror that bit here
    // so the live preview shows the correct totals immediately, without mutating form state
    // (operators keep their toggles intact if they switch back to direct mid-edit). The server
    // re-applies the same forcing in reservationsModel.replace{Options,CustomOptions,Resources}
    // so the wire payload doesn't have to be sanitized here.
    selectedOptions: (form.selectedOptions || [])
      // Exclude only options the pricing engine derives ITSELF (early/late check-in/out, i.e.
      // `autoEnabled = 1`). Options that merely carry `autoOptionType` for the undeletability
      // marker (linen options, since 2026-06-02) ARE part of the manual selection and must
      // round-trip to the server.
      .filter((item) => Number(propertyOptions.find((o) => o.id === Number(item.optionId))?.autoEnabled || 0) !== 1)
      .map((item) => {
        const line = { optionId: Number(item.optionId), quantity: Number(item.quantity || 0), inComplement: item.inComplement == null ? null : (item.inComplement ? 1 : 0) };
        // specs/reservations/multi-property-stays.md rule 15 — a line of a composed stay names the property it is sold on.
        if (item.propertyId != null) {
          line.propertyId = Number(item.propertyId);
          if (item.offered != null) line.offered = Boolean(item.offered);
        }
        // composed-stay-shared-options rule 3 — an article bought for the whole stay is one line, naming no property.
        if (item.stayWide) {
          line.stayWide = true;
          if (item.offered != null) line.offered = Boolean(item.offered);
        }
        // Include the checked occurrences so the live preview re-fetches when the selection changes.
        if (Array.isArray(item.cardOccurrences)) line.cardOccurrences = toWireCardOccurrences(item.cardOccurrences);
        // …and how many covers they serve (specs/options/card-option-served-persons.md §3.2 rule 9).
        if (item.cardPersons != null) line.cardPersons = Number(item.cardPersons);
        if (item.cardNights != null) line.cardNights = Number(item.cardNights);
        if (item.countFollowsParty != null) line.countFollowsParty = Number(item.countFollowsParty) === 1 ? 1 : 0;
        if (item.stayCount != null) line.stayCount = Number(item.stayCount);
        if (item.typedAtParty != null) line.typedAtParty = item.typedAtParty;
        if (item.typedAtNights != null) line.typedAtNights = item.typedAtNights;
        return line;
      })
      .sort((a, b) => a.optionId - b.optionId || Number(a.propertyId || 0) - Number(b.propertyId || 0) || Number(Boolean(a.stayWide)) - Number(Boolean(b.stayWide)))
      // The later lines of an article (rule 85) ride as they are, each naming its own stored line.
      .concat(form.laterOptions || []),
    customOptions: (form.customOptions || [])
      .map((line, index) => ({
        customKey: String(line.customKey || `custom_${index + 1}`),
        description: String(line.description || '').trim(),
        amount: Number(line.amount || 0),
        offered: Boolean(line.offered),
        inComplement: line.inComplement == null ? null : (line.inComplement ? 1 : 0),
      }))
      .filter((line) => line.description && Number(line.amount || 0) > 0)
      .sort((a, b) => a.customKey.localeCompare(b.customKey)),
    selectedResources: (form.selectedResources || [])
      .map((item) => ({ resourceId: Number(item.resourceId), quantity: Number(item.quantity || 0), offered: Boolean(item.offered), inComplement: item.inComplement == null ? null : (item.inComplement ? 1 : 0), sessions: Array.isArray(item.sessions) ? item.sessions : [] }))
      .sort((a, b) => a.resourceId - b.resourceId)
      .concat(form.laterResources || []),
    offeredOptionIds: Array.from(offeredOptionIds).map(Number).sort((a, b) => a - b),
    platform: form.platform,
    touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
    // The explicit operator set only — on a platform sale the engine routes every auto-option to
    // Complément by itself, exactly as on save.
    autoOptionsInComplement: [...(form.autoOptionsInComplement || [])].map(Number).sort((a, b) => a - b),
    // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md — `refreshTouristTax` MUST be a dependency:
    // « Recalculer » flips it (via `touristTaxRefreshRequested`), and without it here the memo
    // stays stale, the live-preview effect never re-fires, and the tax only recomputes after a save.
  }), [selectedProp, form.startDate, form.endDate, form.checkInTime, form.checkOutTime, form.adults, form.children, form.teens, form.babies, form.babyBeds, form.extraGuestSurchargeOffered, form.discountPercent, form.discountTarget, form.stayDiscountMode, form.stayDiscountValue, form.stayDiscountLabel, form.customPrice, form.depositPaid, form.balancePaid, form.depositAmount, form.balanceAmount, form.depositAmountOverride, form.complementAmountOverride, form.complementTypedAmount, form.selectedOptions, form.laterOptions, form.laterResources, form.customOptions, form.selectedResources, propertyOptions, offeredOptionIds, form.platform, form.depositDisabled, form.touristTaxInComplement, form.autoOptionsInComplement, form.platformCommissionAmount, form.acompteCommissionAmount, form.platformGrossAmount, form.platformOptionsAmount, form.platformTouristTaxAmount, form.quoteInstallmentsOffered, form.quoteInstallmentsCount, refreshTouristTax, pluginDrafts]);
  // The clean baseline of the unsaved-changes guard, derived in the render that needs it — never in an effect,
  // which would leave a render comparing the quoted form with no baseline (a flash of « modified »).
  // For an existing record it is the form AS LOADED, with what the quote writes into it once the quote is
  // there (the server recalc reshapes the loaded form once on mount: offered flags, derived amounts); never
  // the live form, so whatever the operator typed meanwhile stays an edit. New records snapshot at once.
  // Once the quote is in it is frozen into `initialSnapshot`; a save or a payment mark moves it from there.
  // A quiet re-read (rule 101) is a load too: its baseline is the form it applies, not the one it replaces.
  const formSettling = loading || rereading;
  if (!formSettling && loadedSnapshot === null) setLoadedSnapshot(formSnapshot);
  let cleanBaseline = initialSnapshot;
  // Rule 40 — a blank new fiche: the logement's defaults, the welcome pack and the quote land on their own and none is an
  // edit, so the baseline follows the form until the operator's first gesture, which freezes what stood before it.
  const baselineFollowsForm = isBlankNewBooking && cleanBaseline === null && !loading;
  if (baselineFollowsForm) cleanBaseline = formSnapshot;
  else if (cleanBaseline === null && !formSettling) {
    const isExistingRecord = Boolean(editingReservationId || editingDevisId);
    // Rule 51 (R25-C2) — a devis prefilled by « Créer un devis » holds a draft saved nowhere: an edit until its first save.
    if (prefillDevis) cleanBaseline = PREFILLED_DEVIS_BASELINE;
    else cleanBaseline = loadedSnapshot !== null ? loadedSnapshot : formSnapshot;
    if (isExistingRecord && pricingQuote) {
      try {
        const loaded = JSON.parse(cleanBaseline);
        const preserveBlankPrice = isIcalImportedBlankPrice && loaded.form.customPrice === '' && loaded.form.totalPrice === '';
        cleanBaseline = JSON.stringify({ ...loaded, form: applyQuoteToBaseline(loaded.form, pricingQuote, lastQuoteAskedLinesRef.current, { preserveBlankPrice }) });
      } catch { /* the loaded form stands */ }
    }
    if (!isExistingRecord || pricingQuote) setInitialSnapshot(cleanBaseline);
  }
  const isDirty = cleanBaseline !== null && formSnapshot !== cleanBaseline;
  const formSnapshotRef = useRef(formSnapshot);
  formSnapshotRef.current = formSnapshot;
  useEffect(() => {
    if (!baselineFollowsForm) return undefined;
    const freeze = () => setInitialSnapshot(formSnapshotRef.current);
    const gestures = ['pointerdown', 'keydown', 'input', 'change', 'click'];
    gestures.forEach((gesture) => document.addEventListener(gesture, freeze, true));
    return () => gestures.forEach((gesture) => document.removeEventListener(gesture, freeze, true));
  }, [baselineFollowsForm]);
  // Review of #727 (H2) — a mark re-reads what the server wrote, then the quote re-prices the form on
  // that state: neither is an edit. A fiche that was clean takes its baseline again once that quote has
  // landed.
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;
  const resnapshotAfterQuoteRef = useRef(null);
  useEffect(() => {
    if (!resnapshotAfterQuoteRef.current || !pricingQuote) return;
    if (pricingQuote === resnapshotAfterQuoteRef.current.quote) return;
    resnapshotAfterQuoteRef.current = null;
    // The baseline takes what the quote wrote into the form, and nothing else: whatever the operator typed
    // while the quote was on its way (a note, a count) stays an edit, so Enregistrer lights up.
    const askedLines = lastQuoteAskedLinesRef.current;
    setInitialSnapshot((prevSnapshot) => {
      // Not frozen yet: the baseline is still derived from the loaded form and the quote, which is right.
      if (!prevSnapshot) return prevSnapshot;
      try {
        const snap = JSON.parse(prevSnapshot);
        return JSON.stringify({ ...snap, form: applyQuoteToBaseline(snap.form, pricingQuote, askedLines, { preserveBlankPrice: false }) });
      } catch { return prevSnapshot; }
    });
  }, [pricingQuote, formSnapshot]);
  const miniVisibleDays = downSm ? 5 : downMd ? 6 : downLg ? 7 : 8;
  // A saved booking keeps the prices it was sold at as long as its placement doesn't move. For a devis
  // that promise has an end date: while the quote is valid its prices are frozen exactly like a
  // reservation's, once expired everything re-prices (specs/devis/devis-extras-parity-and-price-lock.md §3
  // rules 13-14). The server applies the same rule on save — this only keeps the preview honest.
  const isExistingReservationPricingLocked = Boolean(
    (editingReservationId || (editingDevisId && !devisValidity.expired))
      && initialPricingContextRef.current.startDate
      && Number(selectedProp) === Number(initialPricingContextRef.current.propertyId)
      && form.startDate === initialPricingContextRef.current.startDate
      && form.endDate === initialPricingContextRef.current.endDate
  );
  const shouldLockExistingPricing = isExistingReservationPricingLocked && !useCurrentPricing;

  const centerMiniCalendarOnRange = (startDate, endDate) => {
    if (!startDate) return;
    const nights = Math.max(1, diffDays(startDate, endDate || addDays(startDate, 1)));
    const centerDate = addDays(startDate, Math.floor((nights - 1) / 2));
    const newStart = addDays(centerDate, -Math.floor(miniVisibleDays / 2));
    if (newStart) setMiniCalendarStart(newStart);
  };

  // specs/reservations/multi-property-stays.md rules 24-26 — the properties whose minimum stay counts: the fiche's property; in multi the chosen ones; in a
  // privatization every property of the establishment. The minimum itself is the server's.
  const minNightsPropertyIds = () => {
    if (!stayComposition) return selectedProp ? [Number(selectedProp)] : [];
    if (stayComposition.mode === 'multi') return (stayComposition.properties || []).filter((row) => row.occupied).map((row) => Number(row.propertyId));
    return properties.map((p) => Number(p.id));
  };
  const { note: departureNote, proposeDeparture, clearNote: clearDepartureNote } = useDepartureFromMinNights({
    form,
    setDeparture: (endDate) => setForm((prev) => ({ ...prev, endDate })),
    propertyIds: minNightsPropertyIds(),
  });

  // Composed-stay-solo-parity rule 12 — a composed stay's default times are the server's (the latest check-in, the earliest check-out of its properties), else the property's.
  const quotedDefaults = stayComposed ? (pricingQuote || heldQuote) : null;
  const stayDefaultCheckIn = (quotedDefaults && quotedDefaults.defaultCheckIn) || selectedProperty?.defaultCheckIn || '15:00';
  const stayDefaultCheckOut = (quotedDefaults && quotedDefaults.defaultCheckOut) || selectedProperty?.defaultCheckOut || '10:00';
  const isReservationLocked = Boolean(reservationId && existingReservationLocked && !pastUnlocked);

  const updateForm = (changes) => {
    setForm(prev => withPartyGesture(prev, changes));
  };

  const handleMiniDateClick = (dateStr) => {
    if (isReservationLocked || formReadOnly) return;
    miniStripDateChangeRef.current = true;

    const defaultCheckIn = stayDefaultCheckIn;
    const defaultCheckOut = stayDefaultCheckOut;

    if (!miniSelectionAnchor || miniSelectionAnchor === dateStr) {
      setMiniSelectionAnchor(dateStr);
      updateForm({
        startDate: dateStr,
        endDate: addDays(dateStr, 1),
        checkInTime: defaultCheckIn,
        checkOutTime: defaultCheckOut,
      });
      clearDepartureNote();
      proposeDeparture(dateStr);
      return;
    }

    if (dateStr < miniSelectionAnchor) {
      setMiniSelectionAnchor(dateStr);
      updateForm({
        startDate: dateStr,
        endDate: addDays(dateStr, 1),
        checkInTime: defaultCheckIn,
        checkOutTime: defaultCheckOut,
      });
      clearDepartureNote();
      proposeDeparture(dateStr);
      return;
    }

    updateForm({
      startDate: miniSelectionAnchor,
      endDate: dateStr,
      checkInTime: defaultCheckIn,
      checkOutTime: defaultCheckOut,
    });
    setMiniSelectionAnchor('');
  };

  const endArrivalEdit = () => { arrivalEditRangeRef.current = null; };

  const handleManualDateInputChange = (changes) => {
    manualDateInputChangeRef.current = true;
    // specs/reservations/multi-property-stays.md rule 35 — an arrival picked on or after the departure carries the stay along: same number of nights.
    // The nights come from the range the fiche had when the arrival started being edited: a native date input fires a change per typed segment.
    if (changes.startDate && !arrivalEditRangeRef.current && form.startDate && form.endDate) {
      arrivalEditRangeRef.current = { nights: Math.max(1, diffDays(form.startDate, form.endDate)), endDate: form.endDate };
    }
    // The carry is judged against the departure the fiche had when the edit began, so an intermediate value later than it is undone by an earlier final one.
    const range = arrivalEditRangeRef.current;
    let carriedDeparture = {};
    if (changes.startDate && range) {
      carriedDeparture = { endDate: changes.startDate >= range.endDate ? addDays(changes.startDate, range.nights) : range.endDate };
    }
    if (changes.endDate) arrivalEditRangeRef.current = null;
    updateForm({
      ...changes,
      ...carriedDeparture,
      checkInTime: stayDefaultCheckIn,
      checkOutTime: stayDefaultCheckOut,
    });
    clearDepartureNote();
    if (changes.startDate) proposeDeparture(changes.startDate);
  };

  useEffect(() => {
    miniCenteredOnceRef.current = false;
    manualDateInputChangeRef.current = false;
    miniStripDateChangeRef.current = false;
    setMiniSelectionAnchor('');
  }, [selectedProp]);

  useEffect(() => {
    if (!form.startDate) return;

    if (!miniCenteredOnceRef.current) {
      centerMiniCalendarOnRange(form.startDate, form.endDate);
      miniCenteredOnceRef.current = true;
      return;
    }

    // Do not recenter when dates come from mini strip clicks.
    if (miniStripDateChangeRef.current) {
      miniStripDateChangeRef.current = false;
      return;
    }

    // Recenter only when user changed date manually through date inputs.
    if (manualDateInputChangeRef.current) {
      manualDateInputChangeRef.current = false;
      centerMiniCalendarOnRange(form.startDate, form.endDate);
    }
  }, [form.startDate, form.endDate, miniVisibleDays]);

  useEffect(() => {
    if (!miniSelectionAnchor) return;
    if (form.startDate !== miniSelectionAnchor) setMiniSelectionAnchor('');
  }, [form.startDate, miniSelectionAnchor]);

  // Thin wrapper over the pure helper (src/utils/applyQuoteToForm.js). Kept as a useCallback so
  // setForm closures don't re-create the dependency on every render.
  const applyQuoteToForm = useCallback(
    (prev, quote, preserveBlankPrice = false) => applyQuoteToFormPure(prev, quote, { preserveBlankPrice }),
    [],
  );

  const applyQuoteMinNights = useCallback((quote) => {
    setMinNightsState({
      breached: Boolean(quote?.minNightsBreached),
      required: Number(quote?.requiredMinNights || 0),
      nights: Number(quote?.nights || 0),
    });
  }, []);

  return {
    resnapshotAfterQuoteRef, applyQuoteMinNights, updateForm, stayComposition, applyQuoteToForm, pricingQuoteSignature,
    shouldLockExistingPricing, minNightsPropertyIds, proposeDeparture, isReservationLocked, formReadOnly,
    clearDepartureNote, composedLeadId, composedGroups, composedGroupsKey, stayComposed, composedStayCatalogue,
    composedDetail, composedDefaultOf, refreshTouristTax, stayDefaultCheckIn, stayDefaultCheckOut, isClosedFiche,
    formSnapshot, saveBlocked, isDirty, isDirtyRef, isPlatformReservation, miniVisibleDays, handleMiniDateClick,
    centerMiniCalendarOnRange, handleManualDateInputChange, endArrivalEdit, isCancelledReservation, departureNote,
    isTouristTaxFrozen, isSupersededReservation, platformOptions,
  };
}
