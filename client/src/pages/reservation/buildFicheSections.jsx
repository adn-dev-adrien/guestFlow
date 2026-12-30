import PricingSummary from '../../components/PricingSummary';
import PlatformPriceAlert from '../../components/reservation/PlatformPriceAlert';
import PricingNotices from '../../components/reservation/PricingNotices';
import { displayDate, formatCurrency } from '../../utils/formatters';
import { SAVE_BLOCKED_REASON } from './reservationPageHelpers';

// The form context and the pricing summary the sections render with.
export function buildFicheSections(ctx) {
  const {
    formSectionCardSx, lockedSectionSx, formSectionContentSx, sectionGridSx, form, updateForm, isPlatformReservation,
    properties, propertyOptions, propertyOptionGroups, displayableResources, selectedProp,
    handleReservationPropertyChange, miniCalendarStart, setMiniCalendarStart, miniVisibleDays, reservations,
    editingReservationId, handleMiniDateClick, centerMiniCalendarOnRange, arrivalMin, departureMin, departureMax,
    handleManualDateInputChange, endArrivalEdit, datesUnavailableForProperty, datesUnavailableMessage, stayDatesHint,
    minNightsState, minNightsWarning, pricingQuote, liveTimeConflictState, liveTimeConflictMessage, defaultCheckInTime,
    defaultCheckOutTime, isReservationLocked, formReadOnly, extrasWindowOpen, arrivalLines, frozenCustomOptionIds,
    paidCustomOptionIds, isCancelledReservation, refundHost, isClosedFiche, maxGuestsAllowed, maxBabiesAllowed,
    maxSingleBeds, maxDoubleBeds, exceedsGuestsCapacity, exceedsBabiesCapacity, exceedsSingleBedsLimit,
    exceedsDoubleBedsLimit, bedsCapacityMismatch, guestsCount, reservationBedCapacity, requiredRegularBeds,
    maxBabyBedsByRule, remainingBabyBeds, babyBedsOffered, handleSuggestBeds, firstEnabledBedLinenOptionId,
    bedLinenOptionEnabled, bedLinenForcedOptionIds, lockedIncludedOptionIds, quantityPersons, quantityNights,
    toDisplayedQuantity, toBaseQuantity, setOptionEnabled, setOptionQuantity,
    setResourceEnabled, setResourceQuantity, addCustomOption, updateCustomOption, removeCustomOption,
    setOptionInComplement, setResourceInComplement, setAutoOptionInComplement, setOptionCardOccurrences,
    setOptionCardPersons, setOptionTypedCount, setOptionStayCount, setOptionFollowsParty, captureOptionsState,
    restoreOptionsState, setResourceSessions, isDevisMode, reservationId, refreshToCurrentPricing, showStoredSummary,
    storedSummary, accommodationBasePriceDisplay, shownQuote, quotePending, saveThenRun, reloadReservationFinance,
    midStayNoteOpen, setMidStayNoteOpen, midStayNote, refundRegister, refundDialogOpen, setRefundDialogOpen,
    createRefund, deleteRefund, showLiveMoney, storedLedger, checkLedgerEdit, applyLedgerPatch, markFromLedger,
    resendPaymentRequest, withdrawPaymentLink, settlePaymentLink, previewStatementDraft, installmentPlan,
    quotePaymentOffer, setInstallmentPlan, isDirty, storedDepositDisabledLockedReason, generalDepositOff, taxInComplementLockedReason,
    midStayNoteLocks, midStayNoteCheques, pluginBlocks, setPluginBlock, stayComposed, heldQuote, propertyChoices, stayComposition,
    chooseStayComposition, departureNote, composedLeadId, composedGroups, groupCatalogues, composedStayCatalogue,
    setPropertyBeds, selectedClient, saveBlocked, setTouristTaxRefreshRequested, offeredOptionIds,
    availableResources, frozenResources, isIcalSource, selectedProperty, parsedTotalPrice,
    accommodationDiscountedPriceDisplay, setPropertySurchargeOffered, lineIs, setForm, setOfferedOptionIds,
    setResourceOffered, setOptionInComplementFromSummary, setCustomOptionInComplementFromSummary, isFrozenArrivalLine,
    isRefundedOfferedLine, isTouristTaxFrozen, platformOptions, collectRequest, setCollectRequest, requestCollect,
    headline,
  } = ctx;

  // Single bundle exposed to the form section components (StaySection / GuestsBedsSection /
  // ExtrasSection / FinanceSection) via ReservationFormContext. The page keeps owning all state,
  // the pricing pipeline and the handlers — this object is only an exposure layer (no logic moved).
  const formContextValue = {
    // shared styles
    formSectionCardSx, lockedSectionSx, formSectionContentSx, sectionGridSx,
    // core
    form, updateForm,
    // specs/plugins/plugins-phase-p-productisation.md rule 45 — the server's « platform sale » answer.
    isPlatformSale: isPlatformReservation,
    // catalogs
    properties, propertyOptions, propertyOptionGroups, displayableResources,
    // multi-property-stays rule 4, devis-extras-parity-and-price-lock rule 23 — the channels of « Plateforme », the last field of « Séjour »
    platformOptions,
    // stay
    selectedProp, handleReservationPropertyChange,
    miniCalendarStart, setMiniCalendarStart, miniVisibleDays, reservations,
    editingReservationId, handleMiniDateClick, centerMiniCalendarOnRange,
    arrivalMin, departureMin, departureMax, handleManualDateInputChange, endArrivalEdit,
    datesUnavailableForProperty, datesUnavailableMessage, stayDatesHint, minNightsState, minNightsWarning,
    stayRuleNotes: pricingQuote?.stayRuleNotes || [],
    liveTimeConflictState, liveTimeConflictMessage, defaultCheckInTime, defaultCheckOutTime,
    isReservationLocked, formReadOnly, extrasWindowOpen, arrivalLines, frozenCustomOptionIds, paidCustomOptionIds,
    refundHost: isCancelledReservation ? refundHost : null,
    closedActionsHost: isClosedFiche ? refundHost : null,
    // guests / beds
    maxGuestsAllowed, maxBabiesAllowed, maxSingleBeds, maxDoubleBeds,
    exceedsGuestsCapacity, exceedsBabiesCapacity,
    exceedsSingleBedsLimit, exceedsDoubleBedsLimit, bedsCapacityMismatch,
    guestsCount, reservationBedCapacity, requiredRegularBeds,
    maxBabyBedsByRule, remainingBabyBeds, babyBedsOffered, handleSuggestBeds,
    // specs/linen/bed-config-in-linen-card.md — drives the bed-inputs sub-block in ExtrasSection
    // and suppresses the (now-removed) bed inputs from GuestsBedsSection.
    firstEnabledBedLinenOptionId, bedLinenOptionEnabled,
    // §3 rule 4.bis (hotfix follow-up) — bed-linen-flagged option IDs that are property
    // defaults. ExtrasSection forces the Switch ON + disabled for these.
    bedLinenForcedOptionIds,
    // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 4 — the services included in the rate,
    // locked ON so they cannot be removed from the booking.
    lockedIncludedOptionIds,
    // extras
    quantityPersons, quantityNights, toDisplayedQuantity, toBaseQuantity,
    setOptionEnabled, setOptionQuantity, setResourceEnabled, setResourceQuantity,
    addCustomOption, updateCustomOption, removeCustomOption,
    setOptionInComplement, setResourceInComplement, setAutoOptionInComplement,
    // Option-driven planning cards (specs/options/option-planning-card.md §3.2) — occurrence checklist.
    setOptionCardOccurrences,
    // specs/options/card-option-served-persons.md §3.2 — « Personnes servies » on a per-person card option.
    setOptionCardPersons,
    setOptionTypedCount, setOptionStayCount, setOptionFollowsParty,
    captureOptionsState, restoreOptionsState,
    // Hourly-scheduled resource sessions (specs/resources/resource-hourly-scheduling.md §3.2).
    setResourceSessions,
    // finance
    isDevisMode, reservationId, refreshToCurrentPricing,
    // Rule 45 — the brut card follows the stored summary when it shows.
    accommodationBasePriceDisplay: showStoredSummary && storedSummary.accommodationBase != null ? storedSummary.accommodationBase : accommodationBasePriceDisplay,
    pricingQuote: shownQuote,
    pricingQuotePending: quotePending,
    // The stored summary carries the stay's regime before the first live quote arrives.
    storedSummary,
    // specs/sas/mid-stay-notes.md — the « Encaissements en séjour » block drives the save + reload
    // through the page (it owns the pipeline); the block itself holds no reservation logic.
    saveThenRun, reloadReservationFinance,
    // La fenêtre « Nouvelle note » s'ouvre depuis la barre d'actions ET depuis le bloc Finance :
    // l'état et la règle d'accès sont donc calculés ici, une seule fois.
    midStayNoteOpen, setMidStayNoteOpen, midStayNote,
    // specs/payments/reservation-refunds.md — server-owned register + the two mutations, consumed by the
    // « Remboursements » block of the Finance card.
    refunds: refundRegister.refunds,
    refundableLines: refundRegister.refundableLines,
    refundTotals: refundRegister.refundTotals,
    // specs/payments/reservation-refunds.md rule 34 — the trop-perçu, computed by the server with the live quote.
    refundOverpaymentTtc: Number(shownQuote?.overpaymentTtc || 0),
    refundOverpaymentLines: Array.isArray(shownQuote?.overpaymentLines) ? shownQuote.overpaymentLines : [],
    refundDialogOpen, setRefundDialogOpen, createRefund, deleteRefund,
    // specs/payments/reservation-payment-ledger.md — the ledger (live quote first, the stored one until then)
    // and its round-trips.
    // Rule 7 (review of #727) — the stored ledger by default, the live one only once the operator has
    // changed the fiche, never on a locked one; a fiche never saved has only the live one.
    ledger: showLiveMoney ? (shownQuote?.ledger || storedLedger) : storedLedger,
    checkLedgerEdit, applyLedgerPatch, markFromLedger, resendPaymentRequest, withdrawPaymentLink, settlePaymentLink, previewStatementDraft,
    installmentPlan, setInstallmentPlan, quotePaymentOffer, fichePristine: !isDirty,
    // Rule 12 — the summary's « Encaisser » asks the Finance card to open that row's form.
    collectRequest, clearCollectRequest: () => setCollectRequest(null),
    // The live quote reads the stored payments afresh; the GET answers until it arrives.
    depositDisabledLockedReason: shownQuote && shownQuote.depositDisabledLockedReason !== undefined
      ? shownQuote.depositDisabledLockedReason : storedDepositDisabledLockedReason,
    generalDepositOff: shownQuote && shownQuote.generalDepositOff !== undefined ? Boolean(shownQuote.generalDepositOff) : generalDepositOff,
    touristTaxInComplementLockedReason: taxInComplementLockedReason,
    midStayNoteLocks,
    midStayNoteCheques,
    // specs/plugins/plugins-phase-3b-neat.md rule 16 — what plugins draw under an option line: their block,
    // its setter, and what they may need to know about the stay.
    pluginBlocks, setPluginBlock,
    stayComposed,
    stayPropertyLabel: pricingQuote?.composition?.display?.propertyLabel || heldQuote?.composition?.display?.propertyLabel || null,
    // specs/reservations/multi-property-stays.md — « Logement » holds a property or a composition; the options of a composed stay are sold property by property.
    propertyChoices,
    stayCompositionValue: stayComposition ? `${stayComposition.plugin}:${stayComposition.mode || 'privatization'}` : null,
    chooseStayComposition,
    departureNote,
    composedLeadId,
    optionPropertyGroups: stayComposed
      ? composedGroups.map((g) => ({
        propertyId: Number(g.propertyId),
        name: g.name,
        adults: Number(g.adults || 0),
        children: Number(g.children || 0),
        babies: Number(g.babies || 0),
        persons: Number(g.persons || 0),
        defaults: g.defaults || [],
        // Rule 16 — the « Lits bébé » counter lives with the beds; the note of a lowered number rides the property's draft row.
        beds: g.beds ? { ...g.beds, cotsNote: ((stayComposition?.properties || []).find((r) => Number(r.propertyId) === Number(g.propertyId)) || {}).babyBedsNote || null } : null,
        catalogue: groupCatalogues[Number(g.propertyId)] || null,
      }))
      : null,
    composedStayCatalogue,
    setPropertyBeds,
    // The forfait is the stay's; the cleaning and the bed linen of a property are mandatory lines of that property (named by `propertyId`).
    mandatoryOptionLines: stayComposed ? ((pricingQuote || heldQuote)?.optionLines || []).filter((line) => line.mandatory && line.propertyId == null) : [],
    propertyMandatoryLines: stayComposed ? ((pricingQuote || heldQuote)?.optionLines || []).filter((line) => line.mandatory && line.propertyId != null) : [],
    pluginLineContext: {
      reservationId: editingReservationId,
      locked: Boolean(isReservationLocked),
      closedActionsHost: isClosedFiche ? refundHost : null,
      guestName: `${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim(),
    },
  };

  // « Prénom Nom · N° 6600000002 · 07/08 → 13/08 » — the bar's identity line below lg (rule 12).
  const stayIdentity = [
    `${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim(),
    form.reservationNumber ? `N° ${form.reservationNumber}` : '',
    form.startDate && form.endDate ? `${displayDate(form.startDate).slice(0, 5)} → ${displayDate(form.endDate).slice(0, 5)}` : '',
  ].filter(Boolean).join(' · ') || null;

  // Rules 12, 13 — « Reste à percevoir » and « Encaisser · <row> <amount> » are the server's ledger (`closing`, `nextDueKey`, its row); a quote, a closed
  // fiche and a ledger with nothing to collect carry no button. A quote keeps the summary that announces the acompte and the solde.
  const summaryLedger = !isDevisMode && formContextValue.ledger && formContextValue.ledger.closing ? formContextValue.ledger : null;
  const nextRow = summaryLedger && reservationId && !isClosedFiche && summaryLedger.nextDueKey
    ? (summaryLedger.rows || []).find((row) => row.key === summaryLedger.nextDueKey) : null;
  // A row paid in part is announced at its reste; a plan's card is frozen while the fiche is edited, so is the button that opens it.
  const remainder = nextRow && nextRow.action?.kind !== 'mark' ? nextRow.split?.remainders?.[0] : null;
  const planRow = Boolean(nextRow) && !remainder && nextRow.key.startsWith('installment-');
  // A platform payout is announced at its expected net, the figure « Reste à percevoir » counts. No break inside the amount.
  const collectAmount = nextRow ? formatCurrency(remainder ? remainder.dueCents / 100 : nextRow.action?.payout?.expected ?? nextRow.amount).replace(/\s/g, '\u00a0') : null;
  const collect = nextRow
    ? {
      label: `Encaisser · ${nextRow.label} ${collectAmount}`,
      onClick: () => requestCollect(nextRow.key, remainder ? `${remainder.targetKind}:${remainder.targetKey}` : null),
      disabled: Boolean(saveBlocked) || (planRow && isDirty),
    }
    : null;
  // Below lg the sticky bar names what remains to collect, with the button beside it.
  const stickyHeadline = collect && summaryLedger.closing.amount != null
    ? { label: summaryLedger.closing.label, amount: summaryLedger.closing.amount }
    : headline;

  // Rule 50 — the stored amounts go through the very component the live quote does; the stored mode
  // leaves out the per-line controls (rule 52). The form carries the stored deposit and balance then.
  const pricingSummary = (
    <PricingSummary
      mode={showStoredSummary ? 'stored' : 'live'}
      showCoverage={!showLiveMoney && !isDirty}
      ledger={summaryLedger}
      collect={collect}
      ledgerRows={storedLedger ? storedLedger.rows : null}
      topNotice={(
        <>
          <PricingNotices notices={shownQuote?.notices} actionDisabled={saveBlocked} onAction={(action) => { if (action === 'refreshTouristTax') setTouristTaxRefreshRequested(true); }} />
          <PlatformPriceAlert check={shownQuote?.platformPriceCheck} />
        </>
      )}
      quote={showStoredSummary ? storedSummary : shownQuote}
      form={showStoredSummary ? {
        ...form,
        depositAmount: storedSummary.depositAmount,
        balanceAmount: storedSummary.balanceAmount,
        depositDueDate: storedSummary.depositDueDate,
        balanceDueDate: storedSummary.balanceDueDate,
      } : form}
      offeredOptionIds={offeredOptionIds}
      propertyOptions={propertyOptions}
      availableResources={[...availableResources, ...frozenResources]}
      isIcalSource={isIcalSource}
      selectedProperty={selectedProperty}
      parsedTotalPrice={showStoredSummary ? null : parsedTotalPrice}
      accommodationDiscountedPriceDisplay={showStoredSummary ? storedSummary.accommodation : accommodationDiscountedPriceDisplay}
      onToggleExtraGuestOffered={(next) => updateForm({ extraGuestSurchargeOffered: next })}
      onToggleCompositionSurchargeOffered={setPropertySurchargeOffered}
      onToggleOptionOffered={(optionId, next, propertyId) => {
        // Rule 17 — on a composed stay « offered » is the line's (property, article): only that line moves.
        // The stay's early arrival / late departure (`autoExtraHours` echoed by the engine) is no line of the fiche's own: it is offered through the page-wide set, as on a one-property fiche.
        if (propertyId != null && !(form.selectedOptions || []).some((so) => lineIs(so, optionId, propertyId) && so.autoExtraHours !== undefined)) {
          setForm((prev) => ({
            ...prev,
            selectedOptions: (prev.selectedOptions || []).map((so) => (lineIs(so, optionId, propertyId) ? { ...so, offered: Boolean(next) } : so)),
          }));
          return;
        }
        const updated = new Set(offeredOptionIds);
        if (next) updated.add(optionId);
        else updated.delete(optionId);
        setOfferedOptionIds(updated);
      }}
      onToggleCustomOptionOffered={(customKey, next) => updateCustomOption(customKey, { offered: next })}
      onToggleResourceOffered={(resourceId, next) => setResourceOffered(resourceId, next)}
      onToggleOptionInComplement={setOptionInComplementFromSummary}
      onToggleCustomOptionInComplement={setCustomOptionInComplementFromSummary}
      onToggleResourceInComplement={setResourceInComplement}
      onToggleTouristTaxInComplement={(next) => setForm((prev) => ({ ...prev, touristTaxInComplement: Boolean(next) }))}
      touristTaxInComplementLocked={Boolean(taxInComplementLockedReason) && !form.touristTaxInComplement}
      routingLocked={extrasWindowOpen}
      isFrozenLine={isFrozenArrivalLine}
      isRefundedLine={isRefundedOfferedLine}
      isTouristTaxFrozen={isTouristTaxFrozen}
      onRefreshTouristTax={() => setTouristTaxRefreshRequested(true)}
      heldReason={saveBlocked && !showStoredSummary ? SAVE_BLOCKED_REASON : null}
    />
  );

  return {
    stayIdentity, pricingSummary, formContextValue, collect, stickyHeadline,
  };
}
