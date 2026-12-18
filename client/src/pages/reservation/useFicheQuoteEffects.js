import { useState, useEffect, useRef } from 'react';
import { catalogueApi } from '../../services/catalogueApi';
import { clientsApi } from '../../services/clientsApi';
import { reservationsApi } from '../../services/reservationsApi';
import { expandOptionGroups } from '../../utils/optionGroups';
import { resolvePlatformTouristTaxPrefill } from '../../utils/platformTouristTaxPrefill';
import { ficheQuoteBody } from '../../utils/ficheQuoteBody';
import { isQuotableStay } from '../../utils/stayDates';
import { COMPOSED_QUOTE_DELAY_MS } from './reservationPageHelpers';

// Client search, manual price review and the effects that keep the quote and the catalogues current.
export function useFicheQuoteEffects(ctx) {
  const {
    reservationId, loading, form, selectedClient, clientSearchOpen, loadClientsForSearch, clientSearch,
    setSelectedClient, pendingClient, clients, beginOccupiedRequest, selectedProp, initialPricingContextRef,
    windowToday, setOccupiedDates, editingReservationId, customPriceReferenceRef, settledPlacementRef,
    manualPriceReview, preMoveSnapshotRef, offeredOptionIds, quotePending, updateForm, setManualPriceReview,
    setMiniSelectionAnchor, loadPropertyContext, properties, setReservations, setOfferedOptionIds, setForm,
    propertyOptions, shouldLockExistingPricing, frozenOptionUnitByQuantityRef, frozenResourceUnitByQuantityRef,
    useCurrentPricing, refreshTouristTax, editingDevisId, newDevisQuoteMarker, pastUnlocked, savedCustomKeysRef,
    stayComposition, quoteRetryRef, quoteRetry, setQuoteFailure, setQuotePending, setMinNightsState,
    pricingQuoteRequestRef, lastQuoteAskedLinesRef, setPricingQuote, applyQuoteMinNights,
    isIcalImportedBlankPrice, applyQuoteToForm, pricingQuoteRef, pricingQuoteSignature, refundsVersion, quoteFailure,
    pricingQuote, minNightsPropertyIds, arrivalToCompleteRef, proposeDeparture, isReservationLocked, formReadOnly,
    clearDepartureNote, composedLeadId, composedGroups, composedGroupsKey, stayComposed, setPropertyOptions,
  } = ctx;

  // The list feeds the search box only: it is read when the box is what the page shows. An existing stay
  // shows its client by name until « changer » opens the search; while that client is being looked up
  // the box is not shown yet, and if the lookup fails it is (specs/tech/inte-performance.md rule 15).
  const [clientLookupFailed, setClientLookupFailed] = useState(false);
  const clientLookupPending = Boolean(reservationId) && (loading || (Boolean(form.clientId) && !selectedClient && !clientLookupFailed));
  const clientSearchShown = !(selectedClient && !clientSearchOpen) && !clientLookupPending;
  useEffect(() => { if (clientSearchShown) loadClientsForSearch(clientSearch); }, [clientSearch, clientSearchShown]);
  // Keep `selectedClient` (the bold-name display) in sync with the attached clientId — from the
  // search list when present, otherwise fetched directly so it works on initial load / deep-links.
  useEffect(() => {
    if (!form.clientId) { setSelectedClient(pendingClient ? { ...pendingClient, id: null } : null); return undefined; }
    const inList = clients.find((c) => c.id === form.clientId);
    if (inList) { setSelectedClient(inList); return undefined; }
    let cancelled = false;
    setClientLookupFailed(false);
    clientsApi.getClient(form.clientId).then((c) => { if (!cancelled && c) setSelectedClient(c); }).catch(() => { if (!cancelled) setClientLookupFailed(true); });
    return () => { cancelled = true; };
  }, [form.clientId, clients, pendingClient]);
  // Load occupied dates from backend when property or dates change. A range the server refuses (reversed,
  // too long, past the horizon — specs/pricing/establishment-closures.md rule 20) is not asked: it has none.
  useEffect(() => {
    const current = beginOccupiedRequest();
    if (!selectedProp || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      setOccupiedDates([]);
      return;
    }

    const loadOccupiedDates = async () => {
      try {
        const occupied = await reservationsApi.getOccupiedDates(selectedProp, form.startDate, form.endDate, editingReservationId);
        if (current()) setOccupiedDates(occupied || []);
      } catch (err) {
        console.error('Failed to load occupied dates:', err);
        if (current()) setOccupiedDates([]);
      }
    };

    loadOccupiedDates();
  }, [selectedProp, form.startDate, form.endDate, editingReservationId, windowToday]);

  // specs/reservations/manual-price-on-placement-change.md rule 4 — the placement a manual price was decided against: the one it was typed or
  // reviewed on, else the stored placement. The server prices it; no amount is sent.
  const manualPriceReferenceFor = (customPrice) => {
    if (customPrice === '' || customPrice == null) return null;
    const stored = initialPricingContextRef.current;
    const reference = customPriceReferenceRef.current || (stored.startDate ? stored : null);
    return reference && reference.propertyId
      ? { propertyId: Number(reference.propertyId), startDate: reference.startDate, endDate: reference.endDate }
      : null;
  };
  const currentPlacement = { propertyId: Number(selectedProp), startDate: form.startDate, endDate: form.endDate };
  const isSamePlacement = (a, b) => Boolean(a && b) && Number(a.propertyId) === Number(b.propertyId)
    && a.startDate === b.startDate && a.endDate === b.endDate;
  // A manual price typed (or set by a review) is decided against the placement shown at that moment.
  useEffect(() => {
    if (form.customPrice === '' || form.customPrice == null || !selectedProp || !form.startDate || !form.endDate) return;
    customPriceReferenceRef.current = { propertyId: Number(selectedProp), startDate: form.startDate, endDate: form.endDate };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.customPrice]);
  // The fiche as it stands on its settled placement: frozen as soon as a move leaves it, put back by « Annuler le changement ».
  useEffect(() => {
    const settled = settledPlacementRef.current;
    if (manualPriceReview || (settled && !isSamePlacement(settled, currentPlacement))) return;
    preMoveSnapshotRef.current = { propertyId: selectedProp, form, offeredOptionIds };
  });
  // Rule 16 — a move whose review has not come back yet: the save waits for it.
  // Rule 13 of refund-and-complement-math-on-the-server — a complement total typed and not yet converted by the quote is awaited the same way.
  const manualPriceReviewAwaited = (quotePending && Boolean(manualPriceReferenceFor(form.customPrice))
    && !isSamePlacement(manualPriceReferenceFor(form.customPrice), currentPlacement)) || form.complementTypedAmount != null;

  const handleManualPriceReviewConfirm = (key) => {
    const choice = (manualPriceReview?.choices || []).find((c) => c.key === key);
    if (!choice) return;
    const placement = manualPriceReview.placement;
    customPriceReferenceRef.current = { propertyId: placement.propertyId, startDate: placement.startDate, endDate: placement.endDate };
    settledPlacementRef.current = customPriceReferenceRef.current;
    if (key !== 'keep') updateForm({ customPrice: choice.customPrice });
    setManualPriceReview(null);
  };

  const handleManualPriceReviewCancel = async () => {
    const snapshot = preMoveSnapshotRef.current;
    setManualPriceReview(null);
    setMiniSelectionAnchor('');
    if (!snapshot) return;
    if (Number(snapshot.propertyId) !== Number(selectedProp)) {
      await loadPropertyContext(snapshot.propertyId, properties);
      reservationsApi.getReservations({ propertyId: Number(snapshot.propertyId), view: 'occupancy' })
        .then((list) => setReservations(list || []))
        .catch(() => {});
    }
    setOfferedOptionIds(snapshot.offeredOptionIds);
    setForm(snapshot.form);
  };

  // ONE body for every quote of the fiche's own figures (rule 94 reading, loop t16 S16-2 — `utils/ficheQuoteBody.js`): the live
  // preview, the save-time quote (its `resourceLines` are what the save stores), « Actualiser les tarifs » and the ledger re-quote — each
  // built when it is sent, so a save that kept the fiche open (stored row ids, lines no longer new) is in the next one (loop t17 UI17-1).
  const buildFicheQuoteBody = (overrides = {}) => ficheQuoteBody({
    form,
    propertyId: selectedProp,
    catalogue: propertyOptions,
    offeredOptionIds,
    lockedOptionUnits: shouldLockExistingPricing ? frozenOptionUnitByQuantityRef.current : {},
    lockedResourceUnits: shouldLockExistingPricing ? frozenResourceUnitByQuantityRef.current : {},
    forceCurrentPricing: useCurrentPricing,
    refreshTouristTax,
    reservationId: editingReservationId,
    devisId: editingDevisId,
    newDevisQuoteMarker,
    unlockPast: pastUnlocked,
    savedCustomKeys: savedCustomKeysRef.current,
    stayComposition,
  }, overrides);

  // Auto-refresh base price when reservation parameters change
  useEffect(() => {
    const retrying = quoteRetryRef.current !== quoteRetry;
    quoteRetryRef.current = quoteRetry;
    if (!retrying) setQuoteFailure(null);
    if (!selectedProp || !form.startDate || !form.endDate) { setQuotePending(false); return; }

    const start = new Date(`${form.startDate}T00:00:00`);
    const end = new Date(`${form.endDate}T00:00:00`);
    // specs/tech/reservations-backend-mvc.md rule 12 — a stay the server refuses (reversed, too long) is not quoted.
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      setMinNightsState({ breached: false, required: 0, nights: 0 });
      setQuotePending(false);
      return;
    }

    const requestId = ++pricingQuoteRequestRef.current;
    setQuotePending(true);

    const refreshBasePrice = async () => {
      try {
        // A composed stay costs the engine 2N+1 runs (one per property, then the tax): typing waits for a quiet moment.
        if (stayComposition) {
          await new Promise((resolve) => { setTimeout(resolve, COMPOSED_QUOTE_DELAY_MS); });
          if (requestId !== pricingQuoteRequestRef.current) return;
        }
        const reference = manualPriceReferenceFor(form.customPrice);
        const quoteBody = buildFicheQuoteBody(reference ? { customPriceReference: reference } : {});
        lastQuoteAskedLinesRef.current = quoteBody.selectedOptions;
        const calc = await reservationsApi.calculatePrice(quoteBody);

        if (requestId !== pricingQuoteRequestRef.current) return;
        setQuotePending(false);
        setPricingQuote(calc);
        setManualPriceReview(calc.manualPriceReview || null);
        if (!calc.manualPriceReview) {
          settledPlacementRef.current = { propertyId: Number(selectedProp), startDate: form.startDate, endDate: form.endDate };
        }
        applyQuoteMinNights(calc);

        const preserveBlankPrice = isIcalImportedBlankPrice && form.customPrice === '' && form.totalPrice === '';

        setForm(prev => {
          if (prev.startDate !== form.startDate || prev.endDate !== form.endDate || prev.adults !== form.adults || prev.children !== form.children || prev.teens !== form.teens) {
            return prev;
          }
          let next = applyQuoteToForm(prev, calc, preserveBlankPrice);
          // specs/payments/refund-and-complement-math-on-the-server.md rule 11 — the answer to a typed complement total: the stored arrival
          // adjustment it stands for (the quote converted it), then the typed amount is done with.
          if (form.complementTypedAmount != null && prev.complementTypedAmount === form.complementTypedAmount) {
            next = { ...next, complementAmountOverride: calc.complementAmountOverrideDerived ?? prev.complementAmountOverride, complementTypedAmount: null };
          }
          // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rules 4 + 21 — a fiche whose brut has
          // not been entered yet starts from the engine's figure, so everything typed from now on
          // follows the tax-inclusive convention. An iCal-imported booking is already saved, so the
          // test is the brut, not the fiche's age. The decision itself lives in a pure helper.
          const seededTouristTax = resolvePlatformTouristTaxPrefill({
            grossEntered: next.platformGrossAmount !== '' && next.platformGrossAmount != null,
            currentValue: next.platformTouristTaxAmount,
            quote: calc,
          });
          if (seededTouristTax != null) return { ...next, platformTouristTaxAmount: seededTouristTax };
          return next;
        });
      } catch (err) {
        // The form keeps its state (the save quotes again before writing); the screen says the figures are not up to date.
        if (requestId !== pricingQuoteRequestRef.current) return;
        setQuotePending(false);
        // A refusal (4xx: the fiche asks something the server will not price) is not retried as is: its reason shows without
        // « Réessayer », and the next edit asks again. A network or server failure keeps « Réessayer ».
        const status = Number(err && err.status);
        const refused = status >= 400 && status < 500 && status !== 408 && status !== 429;
        setQuoteFailure({ error: err, refused, over: pricingQuoteRef.current });
      }
    };

    refreshBasePrice();
  }, [selectedProp, pricingQuoteSignature, shouldLockExistingPricing, applyQuoteToForm, applyQuoteMinNights, useCurrentPricing, offeredOptionIds, refundsVersion, windowToday, pastUnlocked, quoteRetry]);
  const quoteFailed = Boolean(quoteFailure && quoteFailure.over === pricingQuote);

  // ==================== COMPOSED STAY (specs/reservations/multi-property-stays.md) ====================
  // Rules 24-25 — a change of the properties the minimum stay reads (the fiche's property, a ticked property, the switch to a privatization) asks the
  // rule again: the departure moves only when the stay has become too short. The first value of a fiche (its load) is no change.
  const minNightsIdsKey = minNightsPropertyIds().join(',');
  useEffect(() => {
    if (loading || !arrivalToCompleteRef.current) return;
    const arrival = arrivalToCompleteRef.current;
    arrivalToCompleteRef.current = '';
    if (form.startDate === arrival && !form.endDate) proposeDeparture(arrival);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);
  const lastMinNightsIdsKeyRef = useRef('');
  useEffect(() => {
    const previous = lastMinNightsIdsKeyRef.current;
    lastMinNightsIdsKeyRef.current = minNightsIdsKey;
    if (loading || !previous || previous === minNightsIdsKey || !form.startDate || isReservationLocked || formReadOnly) return;
    proposeDeparture(form.startDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minNightsIdsKey, loading]);
  useEffect(() => { lastMinNightsIdsKeyRef.current = ''; clearDepartureNote(); }, [editingReservationId, editingDevisId]);

  // Rule 22 — the fiche follows the server's lead (the largest property included) once the quote answers: its context, catalogue and caution are the lead's,
  // never those of the first property of the list.
  useEffect(() => {
    if (loading || !composedLeadId || Number(selectedProp) === composedLeadId) return;
    loadPropertyContext(composedLeadId, properties).catch(() => {});
  }, [loading, composedLeadId, selectedProp, properties, loadPropertyContext]);

  // Rule 15 — each group lists its own property's catalogue.
  const [groupCatalogues, setGroupCatalogues] = useState({});
  useEffect(() => {
    const missing = composedGroups.map((g) => Number(g.propertyId)).filter((id) => !groupCatalogues[id]);
    if (missing.length === 0) return undefined;
    let cancelled = false;
    Promise.all(missing.map((id) => catalogueApi.getProperty(id, 'stay').then((detail) => [id, detail]).catch(() => [id, null]))).then((entries) => {
      if (cancelled) return;
      setGroupCatalogues((prev) => {
        const next = { ...prev };
        entries.forEach(([id, detail]) => {
          if (!detail) return;
          const options = Array.isArray(detail.options) ? detail.options : [];
          next[id] = { options, optionGroups: expandOptionGroups(detail.optionGroups, options) || null };
        });
        return next;
      });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composedGroupsKey]);
  // The shared lookups (card config, auto options) read `propertyOptions`: the groups' options join it, whenever the lead's context replaced it.
  useEffect(() => {
    if (!stayComposed) return;
    const known = new Set(propertyOptions.map((o) => Number(o.id)));
    const extra = composedGroups.flatMap((g) => (groupCatalogues[g.propertyId] ? groupCatalogues[g.propertyId].options : []))
      .filter((o, index, all) => !known.has(Number(o.id)) && all.findIndex((x) => Number(x.id) === Number(o.id)) === index);
    if (extra.length) setPropertyOptions((prev) => [...prev, ...extra]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupCatalogues, propertyOptions, composedGroupsKey, stayComposed]);

  return {
    buildFicheQuoteBody, manualPriceReviewAwaited, groupCatalogues, quoteFailed, handleManualPriceReviewConfirm,
    handleManualPriceReviewCancel,
  };
}
