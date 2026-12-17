import { useCallback } from 'react';
import useUnsavedGuard from '../../hooks/useUnsavedGuard';
import { devisApi } from '../../services/devisApi';
import { reservationsApi } from '../../services/reservationsApi';
import { isPlacementUnchanged } from '../../utils/reservationConflicts';
import { navigateBackWithFrom } from '../../utils/navigation';
import { stayDiscountFieldsOf } from '../../utils/ficheQuoteBody';
import { formatCurrency } from '../../utils/formatters';
import { stayDatesMessage } from '../../utils/stayDates';
import { SAVE_BLOCKED_REASON, STAY_COMPOSITION_REFUSALS, formatDate } from './reservationPageHelpers';

// Saving, deleting and cancelling the reservation, and the leave guard.
export function useFicheSave(ctx) {
  const {
    from, selectedProp, form, editingReservationId, setStoredLedger, setRefundedLoweredKeys, setRefundRegister,
    setPluginBlocks, setStoredHeadline, setStoredSummary, setStoredSaleDetail, setStoredDepositDisabledLockedReason,
    setMidStayNoteLocks, setStoredTaxInComplementLockedReason, setConvertToDevisLockedReason, setInstallmentPlan, setQuotePaymentOffer,
    isDirtyRef, resnapshotAfterQuoteRef, pricingQuoteRef, setForm, setInitialSnapshot, setLoadedSnapshot,
    setRefundsVersion, setRefundDialogOpen, refuseSave, initialPricingContextRef, windowToday, pendingClient,
    reservationId, initialSnapshot, isDevisMode, getDateRangeConflictInfo, getTimeConflictState, availableResources,
    buildFicheQuoteBody, setPricingQuote, applyQuoteMinNights, exceedsGuestCapacity, exceedsSingleBedsLimit,
    exceedsDoubleBedsLimit, exceedsGuestsCapacity, guestsCount, maxGuestsAllowed, exceedsBabiesCapacity, babiesCount,
    maxBabiesAllowed, confirm, stayComposition, editingDevisId, refreshTouristTax, offeredOptionIds,
    buildSelectedOptionsPayload, buildCustomOptionsPayload, useCurrentPricing, overwriteOnceRef, loadedUpdatedAtRef,
    settleSavedFiche, formSnapshot, showSuccess, setDatesTaken, setDevisValidity, devisValidity, setReloadToken,
    clearTypedCountFlags, prefillDevis, navigate, unlockPayload, ledgerEditMarkerRef, heatingMoveConfirmedRef,
    setGeneralDepositOff, isReservationLocked, alertDevisDatesRefusal, setStayRefusal, existingReservationLocked,
    pastUnlocked, alert, setCancelBusy, setCancelDialogOpen, saveBlocked, saveInFlightRef, setSaving, leaveActionRef,
    isDirty, setPastUnlocked, quietReloadRef, setRereading, manualPriceReviewAwaited, manualPriceReview,
    setMiniSelectionAnchor,
  } = ctx;

  const todayStr = formatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

  const buildBackUrlWithReservationFocus = useCallback(() => {
    if (!from) return from;
    if (!from.startsWith('/calendar')) return from;

    const [basePath, rawQuery = ''] = from.split('?');
    const params = new URLSearchParams(rawQuery);

    if (selectedProp) params.set('propertyId', String(selectedProp));
    if (form.startDate) params.set('focusStartDate', form.startDate);
    if (form.endDate) params.set('focusEndDate', form.endDate);

    const query = params.toString();
    return query ? `${basePath}?${query}` : basePath;
  }, [from, selectedProp, form.startDate, form.endDate]);

  // Re-read the money the server owns after a note was settled / cancelled. Only the finance fields
  // are patched: the rest of the form is the operator's (possibly dirty) draft and must not move.
  // Best effort (specs/sas/mid-stay-notes.md rule 24 reading R32-C-L2): the re-read follows a write whose outcome is already
  // known, so a failed one never turns a stored write into an error, nor leaves a dialog or a mark waiting.
  const reloadReservationFinance = useCallback(async () => {
    if (!editingReservationId) return;
    let res;
    try { res = await reservationsApi.getReservation(editingReservationId); } catch { return; }
    setStoredLedger(res.ledger || null);
    // specs/pricing/pricing-components.md rule 108 — a refund on the trop-perçu (or its deletion) moves the lines that are no longer put back.
    setRefundedLoweredKeys(new Set((res.refundedLoweredLines || []).map((line) => line.key)));
    // The sold lines moved with the write (specs/payments/reservation-refunds.md rule 43): the refund dialog reads them.
    setRefundRegister({
      refunds: res.refunds || [],
      refundableLines: res.refundableLines || [],
      refundTotals: res.refundTotals || { book: 0, withCash: 0 },
      collectedTtc: Number(res.collectedTtc || 0),
    });
    // specs/accounting/qonto-bank-reconciliation.md rule 39 — the plugins' blocks follow a write that moved the money.
    setPluginBlocks(res.pluginBlocks || {});
    setStoredHeadline(res.storedHeadline || null);
    setStoredSummary(res.storedSummary || null);
    setStoredSaleDetail(res.saleDetail || null);
    setStoredDepositDisabledLockedReason(res.depositDisabledLockedReason || null);
    setMidStayNoteLocks(res.midStayNoteLocks || {});
    setStoredTaxInComplementLockedReason(res.touristTaxInComplementLockedReason || null);
    setConvertToDevisLockedReason(res.convertToDevisLockedReason || null);
    setInstallmentPlan(res.installmentPlan || null);
    const serverWritten = {
      // L'état d'encaissement du complément d'arrivée est écrit par le serveur (les boutons de la
      // carte le PATCHent immédiatement) : le relire ici évite que le formulaire et la base ne
      // divergent, ce qui faisait échouer la fusion des cartes après un dé-marquage.
      complementPaid: Boolean(res.complementPaid),
      complementPaidDate: res.complementPaidDate || '',
      complementPaidCash: Boolean(res.complementPaidCash),
      // specs/payments/single-payment-from-the-fiche.md rule 11bis — les deux échéances du séjour aussi.
      // « Encaisser en une fois » les marque payées côté serveur ; sans ce rafraîchissement le
      // formulaire gardait « non payé », l'affichage retombait dessus au premier re-rendu, et
      // l'enregistrement suivant renvoyait la valeur périmée — ce qui dissolvait le paiement unique.
      depositPaid: Boolean(res.depositPaid),
      depositPaidDate: res.depositPaidDate || '',
      depositPaidCash: Boolean(res.depositPaidCash),
      balancePaid: Boolean(res.balancePaid),
      balancePaidDate: res.balancePaidDate || '',
      balancePaidCash: Boolean(res.balancePaidCash),
      endOfStayComplementAmount: Number(res.endOfStayComplementAmount || 0),
      endOfStayComplementPaid: Boolean(res.endOfStayComplementPaid),
      endOfStayComplementPaidDate: res.endOfStayComplementPaidDate || '',
      endOfStayComplementPaidCash: Boolean(res.endOfStayComplementPaidCash),
      endOfStayComplementDetail: res.endOfStayComplementDetail || null,
      midStaySettledNotes: res.midStaySettledNotes || null,
      arrivalPayment: res.arrivalPayment || null,
      arrivalComplementLines: res.arrivalComplementLines || [],
      checkoutComplement: res.checkoutComplement || null,
      complementDeferredToCheckout: Boolean(res.complementDeferredToCheckout),
      // specs/payments/reservation-payment-ledger.md — the caution is written by the PATCH only (rule 13), and
      // the ledger as stored (rule 1).
      cautionReceived: Boolean(res.cautionReceived),
      cautionReceivedDate: res.cautionReceivedDate || '',
      cautionReturned: Boolean(res.cautionReturned),
      cautionReturnedDate: res.cautionReturnedDate || '',
      cautionAmount: res.cautionAmount,
      platformPayoutAmount: res.platformPayoutAmount == null ? '' : res.platformPayoutAmount,
      platformCommissionAmount: res.platformCommissionAmount == null ? '' : res.platformCommissionAmount,
      // specs/platforms/platform-statement-after-payout.md rule 5 — the statement written by its own PATCH, and the solde it moved.
      platformGrossAmount: res.platformGrossAmount == null || res.platformGrossAmount === '' ? '' : res.platformGrossAmount,
      platformTouristTaxAmount: res.platformTouristTaxAmount == null ? '' : res.platformTouristTaxAmount,
      platformOptionsAmount: res.platformOptionsAmount == null ? '' : res.platformOptionsAmount,
      acompteCommissionAmount: res.acompteCommissionAmount == null ? '' : res.acompteCommissionAmount,
      balanceAmount: Number(res.balanceAmount || 0),
      // Rule 35 — undoing a received acompte freezes it server-side: the form must carry it on.
      depositAmountOverride: res.depositAmountOverride === '' || res.depositAmountOverride == null ? '' : Number(res.depositAmountOverride),
      endOfStayComplementAmountOverride: res.endOfStayComplementAmountOverride == null ? '' : res.endOfStayComplementAmountOverride,
      endOfStayComplementAmountAuto: Number(res.endOfStayComplementAmountAuto || 0),
      complementAdjustment: res.complementAdjustment || null,
    };
    if (!isDirtyRef.current) resnapshotAfterQuoteRef.current = { quote: pricingQuoteRef.current };
    setForm((prev) => ({ ...prev, ...serverWritten }));
    // Review of #727 (H2) — what the server just wrote is not an edit of the operator: the clean
    // baseline moves with it, so a mark never makes the fiche « modified ».
    // Both baselines: the frozen one (once the first quote has landed) and the loaded form the baseline is
    // derived from before that — whichever is current moves with what the server wrote.
    const withServerWritten = (prevSnapshot) => {
      if (!prevSnapshot) return prevSnapshot;
      try {
        const snap = JSON.parse(prevSnapshot);
        return JSON.stringify({ ...snap, form: { ...snap.form, ...serverWritten } });
      } catch { return prevSnapshot; }
    };
    setInitialSnapshot(withServerWritten);
    setLoadedSnapshot(withServerWritten);
    // Le devis live dépend de l'état serveur qu'on vient de changer (report du complément, note
    // encaissée / ajustée) : sans ce rafraîchissement, le panneau de droite garderait l'ancien split
    // pendant que la carte affiche déjà le nouveau (specs/sas/defer-arrival-complement-to-checkout.md
    // §3.3 rule 16).
    setRefundsVersion((v) => v + 1);
  }, [editingReservationId]);

  // specs/payments/reservation-refunds.md rule 34 — after a save confirmed over a trop-perçu: re-read the paid
  // state and open the refund dialog on the amount the server announced.
  // specs/pricing/pricing-components.md rule 112 — the cash part the server named (`overpaymentCash`) opens the dialog's two steps, as the ledger row does.
  const openOverpaymentRefund = useCallback(async (overpaymentTtc, overpaymentLines, method, cashPart) => {
    await reloadReservationFinance();
    if (overpaymentTtc > 0) {
      setRefundDialogOpen({
        overpaymentTtc, overpaymentLines: Array.isArray(overpaymentLines) ? overpaymentLines : null, method: method || undefined, ...(cashPart ? { cashPart } : {}),
      });
    }
  }, [reloadReservationFinance]);

  const saveReservationOnce = async (afterSaveAction = null, forceMinNights = false, forceCapacity = false, forceChangeover = false, forceMaxNights = false, forceOverpayment = false, forceTypedCounts = false) => {
    const safeAfterSaveAction = typeof afterSaveAction === 'function' ? afterSaveAction : null;

    if (!selectedProp) {
      await refuseSave({ title: 'Erreur', message: 'Logement à sélectionner.' });
      return false;
    }

    if (!form.startDate || !form.endDate) {
      await refuseSave({ title: 'Erreur', message: 'Dates à sélectionner.' });
      return false;
    }

    // specs/tech/reservations-backend-mvc.md rules 12-13 — a departure on or before the arrival, a stay too long or a date
    // past the horizon is refused here too.
    const datesMessage = stayDatesMessage(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday });
    if (datesMessage) {
      await refuseSave({ title: 'Erreur', message: datesMessage });
      return false;
    }

    if (!form.clientId && !pendingClient) {
      await refuseSave({ title: 'Erreur', message: 'Client à sélectionner.' });
      return false;
    }

    if (form.startDate < todayStr && !reservationId) {
      await refuseSave({ title: 'Conflit de réservation', message: 'Impossible de réserver dans le passé.' });
      return false;
    }

    // specs/reservations/edit-reservation-blocked-by-overlap.md — on an EXISTING reservation, don't re-block on a
    // pre-existing overlap / capacity conflict the edit didn't introduce (mirrors the server guard).
    // Compare the current form against the loaded snapshot (initialSnapshot = JSON of { selectedProp, form }).
    let loadedSnapshot = null;
    try { loadedSnapshot = initialSnapshot ? JSON.parse(initialSnapshot) : null; } catch { loadedSnapshot = null; }
    const loadedForm = loadedSnapshot && loadedSnapshot.form;
    const placementUnchanged = Boolean(reservationId && loadedForm
      && isPlacementUnchanged({ loadedProp: loadedSnapshot.selectedProp, loadedForm, selectedProp, form }));

    // specs/payments/payment-link-lifecycle.md rule 46 — a devis blocks nothing and is refused only on nights a stay holds,
    // which the server judges (409 DATES_HELD with the stays): the fiche's occupancy check is for reservations.
    if (!placementUnchanged && !isDevisMode) {
      const dateRangeConflictInfo = getDateRangeConflictInfo(form.startDate, form.endDate);
      if (dateRangeConflictInfo) {
        await refuseSave({ title: 'Conflit de réservation', message: dateRangeConflictInfo.message });
        return false;
      }

      const timeConflictState = getTimeConflictState(form);
      if (timeConflictState.message) {
        await refuseSave({ title: 'Conflit de réservation', message: timeConflictState.message });
        return false;
      }
    }

    for (const sr of (form.selectedResources || [])) {
      const resource = availableResources.find(r => r.id === sr.resourceId);
      if (!resource) continue;
      if (resource.isComplex || resource.priceType === 'per_hour') continue;
      if ((Number(sr.quantity) || 0) > Number(resource.available || 0)) {
        await refuseSave({ title: 'Conflit de réservation', message: `La ressource '${resource.name}' n'est plus disponible en quantité suffisante.` });
        return false;
      }
    }

    try {
      // Rule 94 reading (loop t16 S16-2) — the save prices the very body the live preview priced, unlock included.
      const quote = await reservationsApi.calculatePrice(buildFicheQuoteBody());
      setPricingQuote(quote);
      applyQuoteMinNights(quote);

      // specs/reservations/platform-stays-always-saveable.md rule 3 — the SERVER says whether this save judges the
      // capacity (never for a platform stay, nor when neither the party nor the property moved).
      // specs/reservations/composed-stay-solo-parity.md rule 7 — the beds above the inventory are lifted by the same « Forcer l'enregistrement » (the server lifts the beds guard with it).
      const guestsRefused = exceedsGuestCapacity && quote.capacityJudged !== false;
      const bedsRefused = exceedsSingleBedsLimit || exceedsDoubleBedsLimit;
      if ((guestsRefused || bedsRefused) && !forceCapacity) {
        const capacityParts = [];
        if (exceedsGuestsCapacity) capacityParts.push(`voyageurs: ${guestsCount}/${maxGuestsAllowed}`);
        if (exceedsBabiesCapacity) capacityParts.push(`bébés: ${babiesCount}/${maxBabiesAllowed}`);
        const guestsMessage = `Le nombre de personnes dépasse la capacité configurée (${capacityParts.join(' • ')}).`;
        const bedsMessage = 'Le nombre de lits saisi dépasse la capacité configurée du logement.';
        const proceed = await confirm({
          title: guestsRefused ? 'Capacité du logement dépassée' : 'Lits au-delà de la capacité',
          message: `${[guestsRefused ? guestsMessage : null, bedsRefused ? bedsMessage : null].filter(Boolean).join(' ')} Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, true, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      if (quote.minNightsBreached && !forceMinNights) {
        const proceed = await confirm({
          title: 'Durée minimale non respectée',
          message: `Cette réservation contient ${quote.nights} nuit(s), inférieur au minimum requis de ${quote.requiredMinNights} nuit(s). Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, true, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
      }

      // specs/pricing/tariff-recipes.md §3.4 rule 23 — changeover breach: same confirm + force-override
      // pattern as the minimum-nights guard just above.
      if (quote.changeoverBreached && !forceChangeover) {
        const parts = [];
        if (quote.changeoverArrivalBreached) parts.push(`une arrivée le ${quote.requiredArrivalDayLabel}`);
        if (quote.changeoverDepartureBreached) parts.push(`un départ le ${quote.requiredDepartureDayLabel}`);
        const proceed = await confirm({
          title: 'Jour de changement non respecté',
          message: `Ces dates imposent ${parts.join(' et ')}. Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, true, forceMaxNights, forceOverpayment, forceTypedCounts);
      }

      // specs/pricing/tariff-recipes.md §3.4 rule 20bis — maximum stay, mirror of the minimum guard.
      if (quote.maxNightsBreached && !forceMaxNights) {
        const proceed = await confirm({
          title: 'Durée maximale dépassée',
          message: `Cette réservation contient ${quote.nights} nuit(s), au-delà du maximum autorisé de ${quote.requiredMaxNights} nuit(s). Forcer l'enregistrement ?`,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, true, forceOverpayment, forceTypedCounts);
      }

      // specs/options/non-card-option-served-persons.md rule 22 — same confirm + force-override as the stay
      // guards above; the server decides which lines, and refuses the save without this answer.
      if (quote.typedCountAlerts?.length > 0 && !forceTypedCounts) {
        const proceed = await confirm({
          title: 'Quantités saisies à vérifier',
          message: quote.typedCountAlerts.map((alert) => `${alert.title} : ${alert.typed}. ${alert.label}.`).join(' '),
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, true);
      }

      if (isDevisMode) {
        const devisPayload = {
          propertyId: Number(selectedProp),
          ...(stayComposition ? { stayComposition } : {}),
          clientId: form.clientId,
          ...(!form.clientId && pendingClient && !editingDevisId ? { newClient: pendingClient } : {}),
          startDate: form.startDate,
          endDate: form.endDate,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babies: form.babies,
          singleBeds: form.singleBeds === '' ? null : Number(form.singleBeds),
          doubleBeds: form.doubleBeds === '' ? null : Number(form.doubleBeds),
          babyBeds: form.babyBeds === '' ? null : Number(form.babyBeds),
          breakfastTime: form.breakfastTime || null,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          platform: form.platform,
        touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
        autoOptionsInComplement: form.autoOptionsInComplement || [],
        refreshTouristTax,
          status: form.status || 'draft',
          totalPrice: quote.totalPrice,
          touristTaxRate: quote.touristTaxRate || 0,
          touristTaxTotal: quote.touristTaxTotal || 0,
          discountPercent: form.discountPercent,
          discountTarget: form.discountTarget,
          ...stayDiscountFieldsOf(form, quote.platformSale),
          finalPrice: quote.finalPrice,
          customPrice: form.customPrice,
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          depositAmount: quote.depositAmount,
          depositDueDate: quote.depositDueDate,
          balanceAmount: quote.balanceAmount,
          balanceDueDate: quote.balanceDueDate,
          cautionAmount: form.cautionAmount,
          notes: form.notes,
          offeredOptionIds: Array.from(offeredOptionIds),
          selectedOptions: buildSelectedOptionsPayload(),
          customOptions: buildCustomOptionsPayload(),
          // Engine output, exactly like `resources` on a reservation save: it already carries the
          // hourly sessions, the billed units and the routing.
          selectedResources: quote.resourceLines,
          // « Actualiser les tarifs » is the one way to re-price a devis that is still valid — the
          // server otherwise replays the prices it was quoted at (specs/devis/devis-extras-parity-and-price-lock.md
          // §3 rules 13 + 15).
          refreshPricingToCurrent: useCurrentPricing,
          forceTypedCounts,
          // 2026-06-06 — bilingual devis PDF (specs/devis/devis-english-language.md §3 rule 1).
          // Defaults to 'fr' for new devis; persists whatever the operator picked.
          pdfLanguage: form.pdfLanguage || 'fr',
          // specs/payments/quote-installments-switch.md rules 2-3 — null: follows the general setting / 3 installments.
          quoteInstallmentsOffered: form.quoteInstallmentsOffered ?? null,
          quoteInstallmentsCount: form.quoteInstallmentsCount ?? null,
        };

        if (editingDevisId) {
          const savedDevis = await devisApi.updateDevis(editingDevisId, {
            ...devisPayload,
            loadedUpdatedAt: overwriteOnceRef.current ? undefined : (loadedUpdatedAtRef.current || undefined),
          });
          settleSavedFiche(formSnapshot, devisPayload.customOptions)(savedDevis?.options);
          if (overwriteOnceRef.current) loadedUpdatedAtRef.current = savedDevis?.updatedAt || null;
          overwriteOnceRef.current = false;
          if (savedDevis?.retiredPaymentLinks) showSuccess('Devis enregistré. Le lien de paiement en cours est retiré : le montant a changé.');
          // Rule 48 — the marker is live: moved onto free nights, the devis is no longer « Dates prises ».
          setDatesTaken(savedDevis?.datesTaken || null);
          // specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.2 rule 7 reading R32-RES-M1 — the chip shows the validity the save
          // wrote; a quote the save re-issued is re-read so its price lock follows the new promise.
          if (savedDevis) {
            setQuotePaymentOffer(savedDevis.paymentOffer || null);
            setDevisValidity({
              validUntil: savedDevis.validUntil || null,
              expired: Boolean(savedDevis.expired),
              extendable: Boolean(savedDevis.extendable),
              converted: savedDevis.status === 'converted',
            });
            if (Boolean(savedDevis.expired) !== devisValidity.expired) setReloadToken((token) => token + 1);
          }
          clearTypedCountFlags();
          if (safeAfterSaveAction) {
            safeAfterSaveAction();
          }
          return true;
        } else {
          const created = await devisApi.createDevis(devisPayload);
          // Rule 52 (audit R25 N1, D1) — the prefilled entry carries the draft and its client: Back must not re-open
          // them, whichever save created the devis, the bar's or « Enregistrer et quitter ».
          if (created?.id && prefillDevis && safeAfterSaveAction) {
            navigate(`/reservations/new?mode=devis&devisId=${created.id}`, { replace: true });
          }
          if (safeAfterSaveAction) {
            safeAfterSaveAction();
          } else if (created?.id) {
            navigate(`/reservations/new?mode=devis&devisId=${created.id}`, { replace: Boolean(prefillDevis) });
          } else {
            navigate('/devis');
          }
          return true;
        }
      } else if (reservationId) {
        const sentCustomOptions = buildCustomOptionsPayload();
        await reservationsApi.updateReservation(reservationId, {
          ...unlockPayload,
          loadedUpdatedAt: overwriteOnceRef.current ? undefined : (loadedUpdatedAtRef.current || undefined),
          propertyId: Number(selectedProp),
          ...(stayComposition ? { stayComposition } : {}),
          clientId: form.clientId,
          // '' = keep the existing number; a non-empty value is an override (unique-checked server-side).
          reservationNumber: form.reservationNumber || '',
          startDate: form.startDate,
          endDate: form.endDate,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babies: form.babies,
          singleBeds: form.singleBeds === '' ? null : Number(form.singleBeds),
          doubleBeds: form.doubleBeds === '' ? null : Number(form.doubleBeds),
          babyBeds: form.babyBeds === '' ? null : Number(form.babyBeds),
          breakfastTime: form.breakfastTime || null,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          platform: form.platform,
        touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
        autoOptionsInComplement: form.autoOptionsInComplement || [],
        refreshTouristTax,
          totalPrice: quote.totalPrice,
          discountPercent: form.discountPercent,
          discountTarget: form.discountTarget,
          ...stayDiscountFieldsOf(form, quote.platformSale),
          finalPrice: quote.finalPrice,
          customPrice: form.customPrice,
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          depositAmount: quote.depositAmount,
          depositDueDate: quote.depositDueDate,
          // Manual deposit override (specs/payments/editable-deposit-amount.md): '' → null = automatic.
          depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
          // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and
          // every save, so the preview, the fiche total and the stored amount can never disagree.
          complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
          endOfStayComplementAmountOverride: form.endOfStayComplementAmountOverride === '' ? null : Number(form.endOfStayComplementAmountOverride),
          // Per-reservation deposit opt-out (specs/payments/disable-deposit-per-reservation.md).
          // When ON, depositPaid + depositPaidDate are force-zeroed both client-side here
          // and server-side in reservationsController.update.
          depositDisabled: Boolean(form.depositDisabled),
          depositPaid: form.depositDisabled ? false : form.depositPaid,
          depositPaidDate: form.depositDisabled ? null : (form.depositPaidDate || null),
          balanceAmount: quote.balanceAmount,
          balanceDueDate: quote.balanceDueDate,
          balancePaid: form.balancePaid,
          balancePaidDate: form.balancePaidDate || null,
          complementPaid: form.complementPaid,
          complementPaidDate: form.complementPaidDate || null,
          complementAmount: quote.complementAmount,
          platformCommissionAmount: form.platformCommissionAmount === '' ? null : form.platformCommissionAmount,
          acompteCommissionAmount: form.acompteCommissionAmount === '' ? null : form.acompteCommissionAmount,
          platformGrossAmount: form.platformGrossAmount === '' ? null : form.platformGrossAmount,
          platformPayoutAmount: form.platformPayoutAmount === '' ? null : form.platformPayoutAmount,
          platformTouristTaxAmount: form.platformTouristTaxAmount === '' ? null : form.platformTouristTaxAmount,
          platformOptionsAmount: form.platformOptionsAmount === '' ? null : form.platformOptionsAmount,
          cautionAmount: form.cautionAmount,
          // specs/payments/reservation-payment-ledger.md rule 13 — the caution columns are not sent: only the
          // payment PATCH changes them. Rule 23 — the ledger edit this save carries, for the history.
          ledgerAmountEdit: ledgerEditMarkerRef.current || undefined,
          notes: form.notes,
          refreshPricingToCurrent: useCurrentPricing,
          forceMinNights,
          forceCapacity,
          forceChangeover,
          forceMaxNights,
          forceOverpayment,
          forceTypedCounts,
          ...(heatingMoveConfirmedRef.current ? { confirmHeatingMove: true } : {}),
          offeredOptionIds: Array.from(offeredOptionIds),
          options: buildSelectedOptionsPayload(),
          customOptions: sentCustomOptions,
          resources: quote.resourceLines,
        });
        const adoptStored = settleSavedFiche(formSnapshot, sentCustomOptions);
        const overwritten = overwriteOnceRef.current;
        overwriteOnceRef.current = false;
        ledgerEditMarkerRef.current = null;
        // Rule 7 — the stored ledger is what the fiche shows once clean again: re-read it after a save (and the live
        // « Dates prises » marker, specs/payments/payment-link-lifecycle.md rule 48).
        reservationsApi.getReservation(reservationId).then((r) => { if (overwritten) loadedUpdatedAtRef.current = r.updatedAt || null; setDatesTaken(r.datesTaken || null); setStoredLedger(r.ledger || null); setStoredHeadline(r.storedHeadline || null); setStoredSummary(r.storedSummary || null); setStoredDepositDisabledLockedReason(r.depositDisabledLockedReason || null); setGeneralDepositOff(Boolean(r.generalDepositOff)); setMidStayNoteLocks(r.midStayNoteLocks || {}); setRefundedLoweredKeys(new Set((r.refundedLoweredLines || []).map((line) => line.key))); setConvertToDevisLockedReason(r.convertToDevisLockedReason || null); setInstallmentPlan(r.installmentPlan || null); adoptStored(r.options); }).catch(() => {});
        clearTypedCountFlags();
        if (safeAfterSaveAction) {
          safeAfterSaveAction();
          // The page stays open: refetch so the server's `editLock` (floors, window) is fresh. Only on a
          // locked fiche: elsewhere the after-save action is the ledger's mark, whose form must stay
          // open to show a refusal (specs/payments/reservation-payment-ledger.md rules 9-10) — a full reload
          // would close it — and a locked fiche never saves whole to mark a payment.
          if (isReservationLocked) setReloadToken((token) => token + 1);
        } else {
          navigateBackWithFrom(navigate, buildBackUrlWithReservationFocus());
        }
        return true;
      } else {
        await reservationsApi.createReservation({
          ...unlockPayload,
          propertyId: Number(selectedProp),
          ...(stayComposition ? { stayComposition } : {}),
          clientId: form.clientId,
          ...(!form.clientId && pendingClient ? { newClient: pendingClient } : {}),
          // Optional override; blank → the server generates the AAAA-MM-### number.
          reservationNumber: form.reservationNumber || '',
          startDate: form.startDate,
          endDate: form.endDate,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babies: form.babies,
          singleBeds: form.singleBeds === '' ? null : Number(form.singleBeds),
          doubleBeds: form.doubleBeds === '' ? null : Number(form.doubleBeds),
          babyBeds: form.babyBeds === '' ? null : Number(form.babyBeds),
          breakfastTime: form.breakfastTime || null,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          platform: form.platform,
        touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
        autoOptionsInComplement: form.autoOptionsInComplement || [],
        refreshTouristTax,
          totalPrice: quote.totalPrice,
          discountPercent: form.discountPercent,
          discountTarget: form.discountTarget,
          ...stayDiscountFieldsOf(form, quote.platformSale),
          finalPrice: quote.finalPrice,
          customPrice: form.customPrice,
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          depositAmount: quote.depositAmount,
          depositDueDate: quote.depositDueDate,
          // Manual deposit override (specs/payments/editable-deposit-amount.md): '' → null = automatic.
          depositAmountOverride: form.depositAmountOverride === '' ? null : Number(form.depositAmountOverride),
          // specs/sas/adjustable-complement-amounts.md §3.2 — the operator's complement rides every quote and
          // every save, so the preview, the fiche total and the stored amount can never disagree.
          complementAmountOverride: form.complementAmountOverride === '' ? null : Number(form.complementAmountOverride),
          endOfStayComplementAmountOverride: form.endOfStayComplementAmountOverride === '' ? null : Number(form.endOfStayComplementAmountOverride),
          balanceAmount: quote.balanceAmount,
          balanceDueDate: quote.balanceDueDate,
          platformCommissionAmount: form.platformCommissionAmount === '' ? null : form.platformCommissionAmount,
          acompteCommissionAmount: form.acompteCommissionAmount === '' ? null : form.acompteCommissionAmount,
          platformGrossAmount: form.platformGrossAmount === '' ? null : form.platformGrossAmount,
          platformPayoutAmount: form.platformPayoutAmount === '' ? null : form.platformPayoutAmount,
          platformTouristTaxAmount: form.platformTouristTaxAmount === '' ? null : form.platformTouristTaxAmount,
          platformOptionsAmount: form.platformOptionsAmount === '' ? null : form.platformOptionsAmount,
          cautionAmount: form.cautionAmount,
          notes: form.notes,
          forceMinNights,
          forceCapacity,
          forceChangeover,
          forceMaxNights,
          forceTypedCounts,
          offeredOptionIds: Array.from(offeredOptionIds),
          options: buildSelectedOptionsPayload(),
          customOptions: buildCustomOptionsPayload(),
          resources: quote.resourceLines,
        });
        setInitialSnapshot(formSnapshot);
        clearTypedCountFlags();
        if (safeAfterSaveAction) {
          safeAfterSaveAction();
        } else {
          navigateBackWithFrom(navigate, buildBackUrlWithReservationFocus());
        }
        return true;
      }
    } catch (err) {
      if (err?.code === 'MIN_NIGHTS' && !forceMinNights) {
        const proceed = await confirm({
          title: 'Durée minimale non respectée',
          message: err.message || 'La durée minimale configurée pour cette saison n\'est pas respectée. Forcer l\'enregistrement ?',
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, true, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      if (err?.code === 'CHANGEOVER' && !forceChangeover) {
        const proceed = await confirm({
          title: 'Jour de changement non respecté',
          message: err.message || 'Le jour d\'arrivée ou de départ imposé pour ces dates n\'est pas respecté. Forcer l\'enregistrement ?',
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, true, forceMaxNights, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      // specs/payments/reservation-refunds.md rule 34 — the save would leave more collected than the stay now
      // costs. Confirmed, it is saved, the fiche stays open and the refund dialog opens on the amount.
      if (err?.code === 'OVERPAID' && !forceOverpayment) {
        const proceed = await confirm({
          title: 'Trop-perçu',
          message: err.message || 'Le nouveau total est inférieur au montant encaissé.',
          confirmLabel: 'Enregistrer et rembourser',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        return await saveReservationOnce(
          safeAfterSaveAction || (() => openOverpaymentRefund(Number(err.overpaymentTtc || 0), err.overpaymentLines, err.overpaymentMethod, err.overpaymentCash)),
          forceMinNights, forceCapacity, forceChangeover, forceMaxNights, true, forceTypedCounts,
        );
      }
      if (err?.code === 'MAX_NIGHTS' && !forceMaxNights) {
        const proceed = await confirm({
          title: 'Durée maximale dépassée',
          message: err.message || 'La durée maximale configurée pour cette saison est dépassée. Forcer l\'enregistrement ?',
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (proceed) {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, true, forceOverpayment, forceTypedCounts);
        }
        return false;
      }
      // specs/guest-app/guest-bath-session-move.md rule 8 — a bath that heats or is lit is not moved without a word: confirmed, the same save goes again.
      if (err?.code === 'SESSION_MOVE_LOCKED' && !heatingMoveConfirmedRef.current) {
        const proceed = await confirm({
          title: 'Le bain est déjà en chauffe',
          message: 'Le déplacer quand même ?',
          confirmLabel: 'Déplacer quand même',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!proceed) return false;
        heatingMoveConfirmedRef.current = true;
        try {
          return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
        } finally {
          heatingMoveConfirmedRef.current = false;
        }
      }
      if (err?.code === 'STALE_FICHE') {
        overwriteOnceRef.current = false;
        const choice = await confirm({
          title: 'Fiche modifiée entre-temps',
          message: 'Recharger efface la saisie en cours. Enregistrer écrase la version à jour.',
          confirmLabel: 'Recharger',
          secondaryLabel: 'Enregistrer quand même',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (choice === true) setReloadToken((token) => token + 1);
        if (choice === 'secondary') {
          overwriteOnceRef.current = true;
          try {
            return await saveReservationOnce(safeAfterSaveAction, forceMinNights, forceCapacity, forceChangeover, forceMaxNights, forceOverpayment, forceTypedCounts);
          } finally {
            overwriteOnceRef.current = false;
          }
        }
        return false;
      }
      if (await alertDevisDatesRefusal(err)) return false;
      if (STAY_COMPOSITION_REFUSALS.has(err?.code)) {
        setStayRefusal({ code: err.code, field: err.field || null, message: err.message });
        return false;
      }
      await refuseSave({ title: 'Erreur', message: err.message });
      // The end-of-stay complement was collected elsewhere while this fiche was open: reload it so the
      // extras card shows its locked state (specs/sas/mid-stay-extras-on-locked-fiche.md).
      if (err?.code === 'MID_STAY_EXTRAS_CLOSED') setReloadToken((token) => token + 1);
      return false;
    }
  };

  const handleDeleteReservation = async () => {
    if (!reservationId) return;
    const isLockedReservation = Boolean(existingReservationLocked && !pastUnlocked);
    if (isLockedReservation) {
      await alert({
        title: 'Suppression impossible',
        message: 'Cette réservation n\'est plus modifiable. Seules les réservations à venir peuvent être modifiées.',
      });
      return;
    }
    const ok = await confirm({
      title: 'Confirmer la suppression',
      message: 'Supprimer cette réservation ? Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await reservationsApi.deleteReservation(reservationId, { unlockPast: pastUnlocked });
      navigateBackWithFrom(navigate, from);
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message });
    }
  };

  // specs/payments/payment-schedule-and-cancellation.md §3.5 — cancelling for non-payment. Unlike a delete,
  // the reservation survives: its dates go back on sale, its acompte is requalified into an
  // indemnity, and the fiche stays readable. So we reload rather than navigate away.
  const handleCancelReservation = async ({ reason, notifyClient }) => {
    if (!reservationId) return;
    setCancelBusy(true);
    try {
      const result = await reservationsApi.cancelReservation(reservationId, { reason, notifyClient });
      setCancelDialogOpen(false);
      await alert({
        title: 'Séjour annulé',
        message: [
          result?.indemnityAmount > 0
            ? `Les dates sont remises à la vente. ${formatCurrency(result.indemnityAmount)} conservés à titre d'indemnité (hors TVA).`
            : 'Les dates sont remises à la vente. Rien n\'est conservé en indemnité.',
          // Rule 60 reading (audit R45-C-L1) — the sum the notice states, when it is not the indemnity alone.
          result?.keptFromGuest > 0 && Math.round(result.keptFromGuest * 100) !== Math.round((result.indemnityAmount || 0) * 100)
            ? `Somme conservée : ${formatCurrency(result.keptFromGuest)}.`
            : null,
          // specs/plugins/plugins-phase-3a-online-payment.md rule 9 — worded by the server.
          result?.paymentLinksWarning,
          // specs/emails/email-language-fr-en.md rule 12 — the notice asked for and not sent, worded by the server.
          result?.emailWarning,
        ].filter(Boolean).join(' '),
      });
      navigateBackWithFrom(navigate, from);
    } catch (err) {
      await alert({ title: 'Annulation impossible', message: err.message });
    } finally {
      setCancelBusy(false);
    }
  };

  // Every save-first caller (PDF, payment or balance request, status « Accepté », the unsaved-changes dialog, a note, a ledger mark)
  // passes here: mid-switch the logement is the new one while the options are still the old one's (per-property-default-options
  // rule 11); during a panel sale's re-read the form is older than the server's and would delete the sold line (pricing-components
  // rule 101); and while a save is on its way a second one would send the same version and be refused STALE_FICHE after the first
  // lands (rule 101 reading loop t16). The ref answers before React re-renders, so two clicks in one frame cannot both pass.
  const handleSaveReservation = async (...args) => {
    if (saveBlocked || saveInFlightRef.current) return false;
    saveInFlightRef.current = true;
    setSaving(true);
    try {
      return await saveReservationOnce(...args);
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
  };

  // « Enregistrer et quitter »: the leave rides along while the save runs, so a refusal that cannot be lifted can offer « Quitter sans enregistrer » (rule 9).
  const handleSaveAndLeave = async (leave) => {
    leaveActionRef.current = typeof leave === 'function' ? leave : null;
    try {
      return await handleSaveReservation(leave);
    } finally {
      leaveActionRef.current = null;
    }
  };

  const { requestLeave, dialog: unsavedDialog } = useUnsavedGuard({
    isDirty,
    save: handleSaveAndLeave,
    saveDisabledReason: saveBlocked ? SAVE_BLOCKED_REASON : null,
  });

  // Bar-button entry point: handleSaveReservation toggles the `saving` flag around the (recursive) save so the bar Save shows a
  // spinner and can't be double-submitted. specs/design-system/ds-sweep-reservations.md rule 1.
  // Rule 101 — the quiet re-read after a write of « Ventes du séjour » (and its retry when it failed).
  // Rule 94 (reading 2026-11-17, loop t16 UI16-2) — the admin unlock re-asks the quote with `unlockPast`; what that quote writes
  // (an unlocked routing's balance) is not an edit: a clean fiche takes its baseline again once it lands, as after a mark.
  const unlockFiche = () => {
    if (!isDirtyRef.current) resnapshotAfterQuoteRef.current = { quote: pricingQuoteRef.current };
    setPastUnlocked(true);
  };
  const rereadFiche = () => { quietReloadRef.current = true; setRereading(true); setReloadToken((token) => token + 1); };

  const handleSaveClick = () => {
    // specs/reservations/manual-price-on-placement-change.md rule 16 — a pending review is answered before any save.
    if (manualPriceReviewAwaited) return;
    if (manualPriceReview) { setMiniSelectionAnchor(''); return; }
    handleSaveReservation();
  };

  // specs/sas/mid-stay-notes.md §4.2 — a note validated with a catalogue addition must go through the
  // STANDARD save (pricing engine, planning cards, laundry counts…) before it can be settled: the
  // note never bypasses the normal pipeline. `handleSaveReservation(action)` runs the action instead
  // of navigating away, so the operator stays on the fiche.
  const saveThenRun = useCallback((action) => handleSaveReservation(action), [handleSaveReservation]);

  return {
    reloadReservationFinance, handleSaveReservation, requestLeave, buildBackUrlWithReservationFocus, todayStr,
    handleDeleteReservation, saveThenRun, handleSaveClick, unlockFiche, rereadFiche, unsavedDialog,
    handleCancelReservation,
  };
}
