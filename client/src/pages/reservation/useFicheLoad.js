import { useEffect } from 'react';
import { catalogueApi } from '../../services/catalogueApi';
import { clientsApi } from '../../services/clientsApi';
import { devisApi } from '../../services/devisApi';
import { reservationsApi } from '../../services/reservationsApi';
import {
  hydrateSelectedOptions, hydrateLaterLines, hydrateCustomOptions, hydrateSelectedResources, hydrateOfferedOptionIds,
  frozenUnitPrices
} from '../../utils/bookingFormHydration';
import { draftsFromBlocks } from '../../utils/stayComposition';
import { buildGridFromStored as buildCardGridFromStored } from '../../utils/cardOccurrences';
import { isQuotableStay } from '../../utils/stayDates';
import { EMPTY_REFUND_REGISTER, STALE_LOAD, UNPAID_STAY_FORM_FIELDS, largestProperty, markMissingLookup, parseCustomPrice } from './reservationPageHelpers';

// A request started now whose answer is read later: a failure before that read is not an unhandled rejection.
const startEarly = (promise) => { promise.catch(() => {}); return promise; };

// The initial load of the fiche and the availability readers.
export function useFicheLoad(ctx) {
  const {
    beginResourcesRequest, availabilityKey, setAvailableResources, beginBabyBedRequest, babyBedKey,
    setBabyBedAvailability, initLoadSeqRef, quietReloadRef, setLoading, setStoredSaleDetail, setRereadFailed,
    setHeldQuote, pricingQuoteRef, customPriceReferenceRef, settledPlacementRef, setManualPriceReview,
    setInitialSnapshot, setLoadedSnapshot, setPendingClient, setPricingQuote, setPluginDrafts, setStayRefusal,
    resnapshotAfterQuoteRef, setNotFound, arrivalToCompleteRef, setProperties, searchParams, reservationId,
    editingDevisId, setExistingReservationLocked, setFrozenResources, prefillDevis, loadPropertyContext,
    setReservations, setExcludeReservationIdForDevis, setForm, setOfferedOptionIds, loadedUpdatedAtRef, setDatesTaken,
    setEditLock, setRefundedLoweredKeys, setPastUnlocked, addFrozenOptions, setRefundRegister, setPluginBlocks,
    setCgvBlock, setOnlinePayment, setStoredLedger, setStoredHeadline, setStoredSummary,
    setStoredDepositDisabledLockedReason, setGeneralDepositOff, setMidStayNoteLocks, setMidStayNoteCheques,
    setStoredTaxInComplementLockedReason, setConvertToDevisLockedReason, setInstallmentPlan, setQuotePaymentOffer,
    setIsIcalImportedBlankPrice, setIsIcalSource, initialPricingContextRef, setUseCurrentPricing,
    frozenOptionUnitByQuantityRef, savedCustomKeysRef, frozenResourceUnitByQuantityRef, setDevisValidity, windowToday,
    isDevisMode, newDevisQuoteMarker, applyQuoteMinNights, applyPropertyDefaultsAsync,
    setInitError, setRereading, reloadToken, loading, selectedProp, form, editingReservationId,
    excludeReservationIdForDevis, beginClientSearch, setClients,
  } = ctx;

  // ==================== DATA LOADING FUNCTIONS ====================
  // The requests are started apart from their application so a load can overlap them with the property read
  // and still apply every answer in the same order (`read` is the promise a caller started early).
  const requestResources = (startDate, endDate, propertyId, excludeReservationId = null) => startEarly(catalogueApi.getResourcesAvailability({
    propertyId,
    startDate,
    endDate,
    ...(excludeReservationId ? { excludeReservationId } : {}),
  }));

  const requestBabyBeds = (startDate, endDate, propertyId, excludeReservationId = null) => startEarly(catalogueApi.getBabyBedAvailability({
    propertyId,
    startDate,
    endDate,
    ...(excludeReservationId ? { excludeReservationId } : {}),
  }));

  const requestAvailability = (startDate, endDate, propertyId, excludeReservationId = null) => (propertyId && startDate && endDate
    ? {
      resources: requestResources(startDate, endDate, propertyId, excludeReservationId),
      babyBeds: requestBabyBeds(startDate, endDate, propertyId, excludeReservationId),
    }
    : {});

  const loadResourcesAvailability = async (startDate, endDate, propertyId, excludeReservationId = null, read = null) => {
    // No stay range yet (blank fiche, « Nouveau devis », a half-filled date pair): the availability
    // endpoint has nothing to answer, but the resources themselves are already known — they came with
    // the property context. Leave them alone instead of blanking the Ressources block; the refinement
    // (« déjà réservée », remaining quantity) lands as soon as both dates are set.
    const current = beginResourcesRequest();
    if (!propertyId || !startDate || !endDate) return;
    const resources = await (read || requestResources(startDate, endDate, propertyId, excludeReservationId));
    if (!current()) return;
    availabilityKey.current = [propertyId, startDate, endDate, excludeReservationId || ''].join('|');
    setAvailableResources(resources);
  };

  const loadBabyBedAvailability = async (startDate, endDate, propertyId, excludeReservationId = null, read = null) => {
    const current = beginBabyBedRequest();
    if (!propertyId || !startDate || !endDate) {
      babyBedKey.current = '';
      setBabyBedAvailability({ totalQuantity: 0, reserved: 0, available: null });
      return;
    }
    const data = await (read || requestBabyBeds(startDate, endDate, propertyId, excludeReservationId));
    if (!current()) return;
    babyBedKey.current = [propertyId, startDate, endDate, excludeReservationId || ''].join('|');
    setBabyBedAvailability(data || { totalQuantity: 0, reserved: 0, available: 0 });
  };

  // ==================== INITIALIZATION & DATA LOADING ====================
  useEffect(() => {
    // Audit R33-C-L1 — one load per route: a load superseded by a newer one (the re-read after a re-issued devis save,
    // still on its way when « Accepté » has converted and navigated) stops at its next step and writes nothing more.
    const loadSeq = initLoadSeqRef.current + 1;
    initLoadSeqRef.current = loadSeq;
    const isCurrentLoad = () => initLoadSeqRef.current === loadSeq;
    const current = (value) => {
      if (!isCurrentLoad()) throw STALE_LOAD;
      return value;
    };
    const quiet = quietReloadRef.current;
    quietReloadRef.current = false;
    const initPage = async () => {
      try {
        if (!quiet) { setLoading(true); setStoredSaleDetail(null); }
        setRereadFailed(false);
        setHeldQuote(quiet ? pricingQuoteRef.current : null);
        // A (re)load decides its manual price against what it loads (specs/reservations/manual-price-on-placement-change.md rule 4).
        customPriceReferenceRef.current = null;
        settledPlacementRef.current = null;
        setManualPriceReview(null);
        // A (re)load takes its clean baseline again, from what it loads (see the baseline effect).
        setInitialSnapshot(null);
        setLoadedSnapshot(null);
        setPendingClient(null);
        setPricingQuote(null);
        if (!quiet) { setPluginDrafts({}); setStayRefusal(null); }
        resnapshotAfterQuoteRef.current = null;
        setNotFound(false);
        arrivalToCompleteRef.current = '';
        // The stay read does not depend on the properties: it travels with them, and is read where it always was.
        const stayRead = prefillDevis?.form ? null
          : reservationId ? startEarly(reservationsApi.getReservation(reservationId).catch(markMissingLookup))
            : editingDevisId ? startEarly(devisApi.getDevisById(editingDevisId).catch(markMissingLookup)) : null;
        const props = current(await catalogueApi.getProperties());
        setProperties(props);

        // Determine initial property
        const urlPropId = searchParams.get('propertyId');
        const startDate = searchParams.get('startDate');
        const endDate = searchParams.get('endDate');
        const initialPropId = reservationId || editingDevisId
          ? null
          : (urlPropId ? Number(urlPropId) : (props.length > 0 ? (searchParams.get('composition') ? largestProperty(props).id : props[0].id) : ''));
        // Rule 101 (reading 2026-11-17, loop t15 UI15-1) — a quiet re-read keeps the lock it had until the stay read back
        // replaces it: a failed or in-flight re-read never shows a started stay as unlocked.
        if (!quiet) {
          setExistingReservationLocked(false);
          setFrozenResources([]);
        }

        if (prefillDevis?.form) {
          const prefillPropertyId = Number(prefillDevis.propertyId || prefillDevis.form.propertyId || 0) || null;
          if (prefillPropertyId) {
            const occupancyRead = startEarly(reservationsApi.getReservations({ propertyId: prefillPropertyId, view: 'occupancy' }));
            current(await loadPropertyContext(prefillPropertyId, props, isCurrentLoad));

            const allRes = current(await occupancyRead);
            setReservations(allRes || []);
            setExcludeReservationIdForDevis(null);
          }

          setForm((prev) => ({
            ...prev,
            ...prefillDevis.form,
            status: prefillDevis.form.status || prev.status || 'draft',
            propertyId: prefillPropertyId || prefillDevis.form.propertyId || prev.propertyId,
            selectedOptions: prefillDevis.form.selectedOptions || [],
            customOptions: prefillDevis.form.customOptions || [],
            selectedResources: prefillDevis.form.selectedResources || [],
          }));
          setOfferedOptionIds(new Set(prefillDevis.offeredOptionIds || []));
          setPendingClient(prefillDevis.pendingClient || null);
          setLoading(false);
          return;
        }
        
        // Load reservation details if editing
        if (reservationId) {
          const res = current(await stayRead);
          loadedUpdatedAtRef.current = res.updatedAt || null;
          setDatesTaken(res.datesTaken || null);
          setExistingReservationLocked(Boolean(res.editLock?.locked));
          setEditLock(res.editLock || null);
          setRefundedLoweredKeys(new Set((res.refundedLoweredLines || []).map((line) => line.key)));
          setStoredSaleDetail(res.saleDetail || null);
          if (!quiet) setPastUnlocked(false);
          const occupancyRead = startEarly(reservationsApi.getReservations({ propertyId: res.propertyId, view: 'occupancy' }));
          const availabilityReads = requestAvailability(res.startDate, res.endDate, res.propertyId, res.id);
          const loaded = current(await loadPropertyContext(res.propertyId, props, isCurrentLoad));
          const catalogueOptions = addFrozenOptions(loaded.options, res.frozenOptions);
          setFrozenResources(Array.isArray(res.frozenResources) ? res.frozenResources : []);

          // Load all reservations for this property to check conflicts
          const allRes = current(await occupancyRead);
          setReservations(allRes);
          setExcludeReservationIdForDevis(null);

          const importedBlankPrice = res.sourceType === 'ical' && res.totalPrice == null && res.finalPrice == null;
          setForm({
            clientId: res.clientId,
            reservationNumber: res.reservationNumber || '',
            // Where this booking came from. Read-only on the fiche — it is a fact about the past,
            // not a setting (specs/site/site-english-version.md rule 13).
            requestOrigin: res.requestOrigin || null,
            // …and from which source, labelled by the server (specs/site/site-traffic-analytics.md rule 19).
            originLabel: res.originLabel || null,
            originDetail: res.originDetail || null,
            bookingConflictAt: res.bookingConflictAt || null,
            cancelledAt: res.cancelledAt || null,
            kind: res.kind || 'reservation',
            supersededByReservationId: res.supersededByReservationId || null,
            supersededByReservationNumber: res.supersededByReservationNumber || null,
            adults: res.adults || 1,
            children: res.children || 0,
            teens: res.teens || 0,
            babies: res.babies || 0,
            platform: res.platform || 'direct',
            singleBeds: res.singleBeds ?? '',
            doubleBeds: res.doubleBeds ?? '',
            babyBeds: res.babyBeds ?? '',
            breakfastTime: res.breakfastTime || '',
            extraGuestSurchargeOffered: Boolean(res.extraGuestSurchargeOffered),
            totalPrice: importedBlankPrice ? '' : res.totalPrice || 0,
            touristTaxRate: res.touristTaxRate || 0,
            touristTaxTotal: res.touristTaxTotal || 0,
            discountPercent: res.discountPercent || 0,
            discountTarget: res.discountTarget || 'nights',
            stayDiscountMode: res.stayDiscountMode || 'percent',
            stayDiscountValue: res.stayDiscountValue ?? '',
            stayDiscountLabel: res.stayDiscountLabel || '',
            finalPrice: importedBlankPrice ? '' : res.finalPrice || 0,
            customPrice: importedBlankPrice ? '' : parseCustomPrice(res.customPrice),
            depositAmount: res.depositAmount || 0,
            depositDueDate: res.depositDueDate || '',
            // Manual deposit override (specs/payments/editable-deposit-amount.md): server returns '' when auto.
            depositAmountOverride: res.depositAmountOverride === '' || res.depositAmountOverride == null ? '' : Number(res.depositAmountOverride),
            balanceAmount: res.balanceAmount || 0,
            balanceDueDate: res.balanceDueDate || '',
            cautionAmount: res.cautionAmount || 0,
            cautionReceived: res.cautionReceived || false,
            cautionReceivedDate: res.cautionReceivedDate || '',
            cautionReturned: res.cautionReturned || false,
            cautionReturnedDate: res.cautionReturnedDate || '',
            notes: res.notes || '',
            // Per-item routing (spec force-item-to-complement.md): hydrate `inComplement` +
            // captured contribs so PricingSummary can render `[compl.]` chips and split lines
            // where current totalPrice > acompteContribTtc + soldeContribTtc. Shared with the devis
            // branch below — one mapper, so neither can drift again.
            selectedOptions: hydrateSelectedOptions(res.options, res, catalogueOptions, buildCardGridFromStored),
            ...hydrateLaterLines(res.options, res.resources),
            customOptions: hydrateCustomOptions(res.options),
            selectedResources: hydrateSelectedResources(res.resources),
            checkInTime: res.checkInTime || '15:00',
            checkOutTime: res.checkOutTime || '10:00',
            startDate: res.startDate,
            endDate: res.endDate,
            propertyId: res.propertyId,
            depositPaid: res.depositPaid || false,
            depositPaidDate: res.depositPaidDate || '',
            depositDisabled: Boolean(res.depositDisabled),
            balancePaid: res.balancePaid || false,
            balancePaidDate: res.balancePaidDate || '',
            // specs/sas/collect-stay-payment-at-check-in.md §3.4 rule 20 — read-only markers: the séjour
            // was collected at the door in the caisse interne. The choice is made in the SAS; the
            // fiche only says so (and the server clears the flag when a bucket is un-ticked here).
            depositPaidCash: Boolean(res.depositPaidCash),
            balancePaidCash: Boolean(res.balancePaidCash),
            complementPaid: Boolean(res.complementPaid),
            complementPaidDate: res.complementPaidDate || '',
            complementPaidCash: Boolean(res.complementPaidCash),
            // End-of-stay complement (departure SAS) — surfaced on the fiche like the arrival complement
            // (specs/sas/cash-complement-and-endofstay-finance.md §3.1).
            endOfStayComplementAmount: Number(res.endOfStayComplementAmount || 0),
            endOfStayComplementPaid: Boolean(res.endOfStayComplementPaid),
            endOfStayComplementPaidDate: res.endOfStayComplementPaidDate || '',
            endOfStayComplementPaidCash: Boolean(res.endOfStayComplementPaidCash),
            endOfStayComplementDetail: res.endOfStayComplementDetail || null,
            // specs/sas/mid-stay-notes.md §3.1 — history of what was collected DURING the stay.
            midStaySettledNotes: res.midStaySettledNotes || null,
            // specs/payments/single-payment-at-check-in.md §3.4 — the single payment made at the door, already
            // shaped by the server (amount, means, buckets covered). `null` when there was none.
            arrivalPayment: res.arrivalPayment || null,
            // specs/sas/lock-at-arrival-time-and-arrival-complement-lines.md rule 7 — what the arrival complement contains.
            arrivalComplementLines: res.arrivalComplementLines || [],
            // specs/sas/defer-arrival-complement-to-checkout.md §3.2 — « En fin de séjour » at check-in:
            // the fiche then shows ONE complement, built server-side (amount + lines + paid state).
            complementDeferredToCheckout: Boolean(res.complementDeferredToCheckout),
            checkoutComplement: res.checkoutComplement || null,
            // specs/sas/adjustable-complement-amounts.md §3.1 — '' when the bucket is on automatic.
            complementAmountOverride: res.complementAmountOverride == null ? '' : res.complementAmountOverride,
            complementOfferedGaps: (() => { try { return JSON.parse(res.complementOfferedGaps) || []; } catch { return []; } })(),
            removeAddedGuests: false,
            endOfStayOfferedLines: null,
            endOfStayComplementAmountOverride: res.endOfStayComplementAmountOverride == null ? '' : res.endOfStayComplementAmountOverride,
            endOfStayComplementAmountAuto: Number(res.endOfStayComplementAmountAuto || 0),
            // specs/sas/adjustable-complement-amounts.md §3.6 — plancher + ventilation prêts à rendre.
            complementAdjustment: res.complementAdjustment || null,
            platformCommissionAmount: res.platformCommissionAmount == null || res.platformCommissionAmount === '' ? '' : res.platformCommissionAmount,
            acompteCommissionAmount: res.acompteCommissionAmount == null || res.acompteCommissionAmount === '' ? '' : res.acompteCommissionAmount,
            platformGrossAmount: res.platformGrossAmount == null || res.platformGrossAmount === '' ? '' : res.platformGrossAmount,
            platformPayoutAmount: res.platformPayoutAmount == null || res.platformPayoutAmount === '' ? '' : res.platformPayoutAmount,
            platformTouristTaxAmount: res.platformTouristTaxAmount == null || res.platformTouristTaxAmount === '' ? '' : res.platformTouristTaxAmount,
            platformOptionsAmount: res.platformOptionsAmount == null || res.platformOptionsAmount === '' ? '' : res.platformOptionsAmount,
            touristTaxInComplement: Boolean(res.touristTaxInComplement),
            // Auto-options that were flipped to Complément on this reservation. Their inComplement
            // bit lives in `reservation_options`, but they're not part of form.selectedOptions
            // (auto-options have their own server-side channel) — keep them in a parallel array.
            // Discriminator: `autoEnabled = 1` only, NOT autoOptionType (which the linen options
            // also carry since 2026-06-02 — they ARE in form.selectedOptions like any manual option).
            autoOptionsInComplement: (res.options || [])
              .filter((o) => !o.isCustom && Number(o.autoEnabled || 0) === 1 && Number(o.inComplement || 0) === 1)
              .map((o) => Number(o.optionId)),
          });
          // specs/payments/reservation-refunds.md §4.3 — the register rides the fiche payload.
          setRefundRegister({
            refunds: res.refunds || [],
            refundableLines: res.refundableLines || [],
            refundTotals: res.refundTotals || { book: 0, withCash: 0 },
            collectedTtc: Number(res.collectedTtc || 0),
          });
          setPluginBlocks(res.pluginBlocks || {});
          setPluginDrafts(draftsFromBlocks(res.pluginBlocks));
          setCgvBlock(res.cgv || null);
          setOnlinePayment(res.onlinePayment || null);
          setStoredLedger(res.ledger || null);
          setStoredHeadline(res.storedHeadline || null);
          setStoredSummary(res.storedSummary || null);
          setStoredDepositDisabledLockedReason(res.depositDisabledLockedReason || null);
    setGeneralDepositOff(Boolean(res.generalDepositOff));
          setGeneralDepositOff(Boolean(res.generalDepositOff));
          setMidStayNoteLocks(res.midStayNoteLocks || {});
          setMidStayNoteCheques(res.midStayNoteCheques || {});
          setStoredTaxInComplementLockedReason(res.touristTaxInComplementLockedReason || null);
          setConvertToDevisLockedReason(res.convertToDevisLockedReason || null);
          setInstallmentPlan(res.installmentPlan || null);
          setPricingQuote(null);
          setIsIcalImportedBlankPrice(importedBlankPrice);
          setIsIcalSource(res.sourceType === 'ical');

          initialPricingContextRef.current = {
            propertyId: res.propertyId,
            startDate: res.startDate,
            endDate: res.endDate,
          };
          
          // Charger les options offertes depuis le flag persistant
          setOfferedOptionIds(hydrateOfferedOptionIds(res.options));

          setUseCurrentPricing(false);
          frozenOptionUnitByQuantityRef.current = frozenUnitPrices(res.options, 'optionId');
          savedCustomKeysRef.current = new Set();
          frozenResourceUnitByQuantityRef.current = frozenUnitPrices(res.resources, 'resourceId');

          // Load resources
          current(await loadResourcesAvailability(res.startDate, res.endDate, res.propertyId, res.id, availabilityReads.resources));
          current(await loadBabyBedAvailability(res.startDate, res.endDate, res.propertyId, res.id, availabilityReads.babyBeds));
        } else if (editingDevisId) {
          const devis = current(await stayRead);
          loadedUpdatedAtRef.current = devis.updatedAt || null;
          setCgvBlock(devis.cgv || null);
          setOnlinePayment(devis.onlinePayment || null);
          const occupancyRead = startEarly(reservationsApi.getReservations({ propertyId: devis.propertyId, view: 'occupancy' }));
          const availabilityReads = requestAvailability(devis.startDate, devis.endDate, devis.propertyId, null);
          const loaded = current(await loadPropertyContext(devis.propertyId, props, isCurrentLoad));
          const catalogueOptions = addFrozenOptions(loaded.options, devis.frozenOptions);
          setFrozenResources(Array.isArray(devis.frozenResources) ? devis.frozenResources : []);

          const allRes = current(await occupancyRead);
          setReservations(allRes || []);

          // Exclude the reservation that matches this devis' dates (if it was transformed into a reservation)
          const matchingRes = (allRes || []).find(
            (r) => r.startDate === devis.startDate && r.endDate === devis.endDate
          );
          if (matchingRes) {
            setExcludeReservationIdForDevis(matchingRes.id);
          }

          setForm({
            clientId: devis.clientId,
            requestOrigin: devis.requestOrigin || null,
            publicUpdatedAfterSendAt: devis.publicUpdatedAfterSendAt || null,
            originLabel: devis.originLabel || null,
            originDetail: devis.originDetail || null,
            adults: devis.adults || 1,
            children: devis.children || 0,
            teens: devis.teens || 0,
            babies: devis.babies || 0,
            platform: devis.platform || 'direct',
            status: devis.status || 'draft',
            singleBeds: devis.singleBeds ?? '',
            doubleBeds: devis.doubleBeds ?? '',
            babyBeds: devis.babyBeds ?? '',
            breakfastTime: devis.breakfastTime || '',
            extraGuestSurchargeOffered: Boolean(devis.extraGuestSurchargeOffered),
            totalPrice: devis.totalPrice || 0,
            touristTaxRate: devis.touristTaxRate || 0,
            touristTaxTotal: devis.touristTaxTotal || 0,
            discountPercent: devis.discountPercent || 0,
            stayDiscountMode: devis.stayDiscountMode || 'percent',
            stayDiscountValue: devis.stayDiscountValue ?? '',
            stayDiscountLabel: devis.stayDiscountLabel || '',
            finalPrice: devis.finalPrice || 0,
            customPrice: parseCustomPrice(devis.customPrice),
            depositAmount: devis.depositAmount || 0,
            depositDueDate: devis.depositDueDate || '',
            balanceAmount: devis.balanceAmount || 0,
            balanceDueDate: devis.balanceDueDate || '',
            cautionAmount: devis.cautionAmount || 0,
            cautionReceived: false,
            cautionReceivedDate: '',
            cautionReturned: false,
            cautionReturnedDate: '',
            notes: devis.notes || '',
            // Same mapper as the reservation branch above — occurrences, sessions, routing and
            // custom-option ids all come back (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 12).
            selectedOptions: hydrateSelectedOptions(devis.options, devis, catalogueOptions, buildCardGridFromStored),
            customOptions: hydrateCustomOptions(devis.options),
            selectedResources: hydrateSelectedResources(devis.resources),
            checkInTime: devis.checkInTime || '15:00',
            checkOutTime: devis.checkOutTime || '10:00',
            startDate: devis.startDate,
            endDate: devis.endDate,
            propertyId: devis.propertyId,
            // 2026-06-06 — bilingual PDF (specs/devis/devis-english-language.md §3 rule 1).
            pdfLanguage: devis.pdfLanguage || 'fr',
            // specs/payments/quote-installments-switch.md — the devis's own switch (null follows the general setting) and count (null = 3).
            quoteInstallmentsOffered: devis.quoteInstallmentsOffered ?? null,
            quoteInstallmentsCount: devis.quoteInstallmentsCount ?? null,
            ...UNPAID_STAY_FORM_FIELDS,
            touristTaxInComplement: Boolean(devis.touristTaxInComplement),
            autoOptionsInComplement: (devis.options || [])
              .filter((o) => !o.isCustom && Number(o.autoEnabled || 0) === 1 && Number(o.inComplement || 0) === 1)
              .map((o) => Number(o.optionId)),
          });

          setOfferedOptionIds(hydrateOfferedOptionIds(devis.options));
          setPluginBlocks(devis.pluginBlocks || {});
          setPluginDrafts(draftsFromBlocks(devis.pluginBlocks));
          // A devis carries no money movement, so it can carry no refund either.
          setRefundRegister(EMPTY_REFUND_REGISTER);
          setPricingQuote(null);
          setIsIcalImportedBlankPrice(false);
          setIsIcalSource(false);
          setUseCurrentPricing(false);
          // The server replays the quoted prices while the devis is valid; the fiche mirrors that by
          // pinning the same unit prices in its live preview (§3 rule 13).
          setQuotePaymentOffer(devis.paymentOffer || null);
          setDevisValidity({
            validUntil: devis.validUntil || null,
            expired: Boolean(devis.expired),
            extendable: Boolean(devis.extendable),
            converted: devis.status === 'converted',
          });
          setDatesTaken(devis.datesTaken || null);
          frozenOptionUnitByQuantityRef.current = frozenUnitPrices(devis.options, 'optionId');
          savedCustomKeysRef.current = new Set();
          frozenResourceUnitByQuantityRef.current = frozenUnitPrices(devis.resources, 'resourceId');
          initialPricingContextRef.current = {
            propertyId: devis.propertyId,
            startDate: devis.startDate,
            endDate: devis.endDate,
          };

          current(await loadResourcesAvailability(devis.startDate, devis.endDate, devis.propertyId, null, availabilityReads.resources));
          current(await loadBabyBedAvailability(devis.startDate, devis.endDate, devis.propertyId, null, availabilityReads.babyBeds));
        } else if (initialPropId) {
          // A brand-new booking — reservation OR devis. One branch for the three entry points
          // (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 2): the calendar (propertyId +
          // both dates), the dashboard « + » (a start date only) and the blank forms
          // (« Nouvelle réservation », « Nouveau devis »). Whatever the URL carries, the logement's
          // context — catalogue, categories, resources, defaults, caution, horaires — is loaded the
          // same way; only the pricing quote needs a complete stay range.
          const hasStayRange = isQuotableStay(startDate, endDate, { today: windowToday });
          const occupancyRead = startEarly(reservationsApi.getReservations({ propertyId: initialPropId, view: 'occupancy' }));
          // A URL range the fiche refuses (rules 12-13) is asked for nothing: its departure is dropped.
          const availabilityReads = requestAvailability(startDate, hasStayRange ? endDate : '', initialPropId);
          const { property: prop } = current(await loadPropertyContext(initialPropId, props, isCurrentLoad));
          // specs/reservations/multi-property-stays.md rule 34 — a new devis opens on today's arrival; a lone arrival gets its departure from rule 24.
          const arrival = startDate || (isDevisMode ? windowToday : '');
          arrivalToCompleteRef.current = arrival && !hasStayRange ? arrival : '';
          const defaultCheckIn = prop?.defaultCheckIn || '15:00';
          const defaultCheckOut = prop?.defaultCheckOut || '10:00';

          const calc = hasStayRange
            ? await reservationsApi.calculatePrice({
              propertyId: initialPropId,
              startDate,
              endDate,
              checkInTime: defaultCheckIn,
              checkOutTime: defaultCheckOut,
              adults: 1,
              children: 0,
              teens: 0,
              extraGuestSurchargeOffered: false,
              offeredOptionIds: [],
              platform: 'direct',
              ...newDevisQuoteMarker,
            })
            : null;
          current();
          if (calc) {
            setPricingQuote(calc);
            applyQuoteMinNights(calc);
          }

          const allRes = current(await occupancyRead);
          setReservations(allRes);
          setExcludeReservationIdForDevis(null);

          setForm({
            clientId: null,
            adults: 1,
            children: 0,
            teens: 0,
            babies: 0,
            platform: 'direct',
            singleBeds: '',
            doubleBeds: '',
            babyBeds: '',
            extraGuestSurchargeOffered: false,
            totalPrice: calc ? calc.totalPrice : 0,
            touristTaxRate: calc?.touristTaxRate || 0,
            touristTaxTotal: calc?.touristTaxTotal || 0,
            discountPercent: 0,
            stayDiscountMode: 'percent',
            stayDiscountValue: '',
            stayDiscountLabel: '',
            finalPrice: calc ? calc.totalPrice : 0,
            customPrice: '',
            depositAmount: calc ? calc.depositAmount : 0,
            depositDueDate: calc ? calc.depositDueDate : '',
            balanceAmount: calc ? calc.balanceAmount : 0,
            balanceDueDate: calc ? calc.balanceDueDate : '',
            cautionAmount: prop?.defaultCautionAmount ?? 0,
            cautionReceived: false,
            cautionReceivedDate: '',
            cautionReturned: false,
            cautionReturnedDate: '',
            notes: '',
            selectedOptions: [],
            customOptions: [],
            selectedResources: [],
            checkInTime: calc?.defaultCheckIn || defaultCheckIn,
            checkOutTime: calc?.defaultCheckOut || defaultCheckOut,
            // A lone `?startDate=` (dashboard / calendar « + ») is honoured too — it used to be
            // dropped on the floor because only the complete-range branch read the URL.
            startDate: arrival,
            endDate: hasStayRange ? endDate : '',
            propertyId: initialPropId,
            ...UNPAID_STAY_FORM_FIELDS,
          });

          // A URL range the fiche refuses (rules 12-13) is asked for nothing: its departure is dropped above.
          current(await loadResourcesAvailability(startDate, hasStayRange ? endDate : '', initialPropId, null, availabilityReads.resources));
          current(await loadBabyBedAvailability(startDate, hasStayRange ? endDate : '', initialPropId, null, availabilityReads.babyBeds));
          // §3.7 — pre-populate selectedOptions with the property's defaults (linen options
          // typically). Soft-fail; awaiting so the form is consistent before the user can interact.
          // A fiche opened to compose the stay takes each property's defaults from the composition, never the first property's (multi-property-stays rule 17).
          if (!searchParams.get('composition')) current(await applyPropertyDefaultsAsync(initialPropId, isCurrentLoad));
        }

        setLoading(false);
      } catch (err) {
        if (err === STALE_LOAD || !isCurrentLoad()) return;
        if (quiet) setRereadFailed(true);
        else if (err && err.status === 404 && err.missingLookup) setNotFound(true);
        else setInitError(true);
        setLoading(false);
      } finally {
        if (isCurrentLoad()) setRereading(false);
      }
    };

    initPage();
  }, [reservationId, editingDevisId, searchParams, prefillDevis, reloadToken]);


  // The availability used to refresh only at init and when the Logement select changed — so typing
  // the dates on a blank fiche never triggered it, and « déjà réservée » / the remaining quantity
  // stayed stale (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.2 rule 9). Until both dates
  // are set the catalogue from the property context stands in, so the block is never empty. A range the server
  // refuses (specs/tech/reservations-backend-mvc.md rules 12-13) is not asked either.
  useEffect(() => {
    if (loading) return;
    if (!selectedProp || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      beginResourcesRequest();
      return;
    }
    const excludeId = editingReservationId || excludeReservationIdForDevis || null;
    if (availabilityKey.current === [selectedProp, form.startDate, form.endDate, excludeId || ''].join('|')) {
      // Back on the range already shown: an answer still on its way is for the range just left.
      beginResourcesRequest();
      return;
    }
    loadResourcesAvailability(form.startDate, form.endDate, selectedProp, excludeId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, selectedProp, form.startDate, form.endDate, editingReservationId, excludeReservationIdForDevis, windowToday]);

  // The cots follow the dates like the resources above (audit R22-C6; specs/tech/reservations-backend-mvc.md
  // rule 17). A range the server would refuse has no answer: the hint waits and the ceiling stands aside.
  useEffect(() => {
    if (loading) return;
    if (!selectedProp || !isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday })) {
      loadBabyBedAvailability('', '', selectedProp).catch(() => {});
      return;
    }
    const excludeId = editingReservationId || excludeReservationIdForDevis || null;
    if (babyBedKey.current === [selectedProp, form.startDate, form.endDate, excludeId || ''].join('|')) {
      beginBabyBedRequest();
      return;
    }
    loadBabyBedAvailability(form.startDate, form.endDate, selectedProp, excludeId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, selectedProp, form.startDate, form.endDate, editingReservationId, excludeReservationIdForDevis, windowToday]);

  const loadClientsForSearch = async (q) => {
    const current = beginClientSearch();
    const data = await clientsApi.getClients(q);
    if (current()) setClients(data);
  };

  return {
    loadClientsForSearch, loadResourcesAvailability, loadBabyBedAvailability,
  };
}
