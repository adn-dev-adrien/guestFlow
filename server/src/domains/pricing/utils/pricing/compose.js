/**
 * COMPOSE — the `stayQuote` pipeline plus `shape()` to the quote the callers read (specs/pricing/pricing-components.md §3 rule 4).
 *
 * Contract: `compose(input)` takes the engine input as the loader completed it (`models/pricingInputModel.js`), runs
 * `stayQuote` and shapes the resulting context into the 137-key quote `calculateReservationQuote` has always returned —
 * or, when a step halted the run (a stay with no night), shapes the halted quote itself. `shape(ctx)` names keys: every figure is a
 * step's (rule 51). What it still derives itself is presentation of those figures, moved verbatim from the engine: the
 * rounded accommodation, the in-brut guest count, the original tourist tax, the tariff snapshot (`tariffSnapshot`: the extra
 * guest tiers and nights, the free units granted), the tax base of a platform pin and the headline / summary cascade.
 *
 * Pure: no DB, no clock, no settings.
 */
const { roundMoney } = require('../../../../shared/money');
const { extraGuestNightSeason } = require('./extraGuests');
const { quoteHeadline, summaryCascade } = require('../quoteHeadline');
const { stayQuote, salePipelineOf, touristTaxFigure: touristTaxSlice } = require('./pipelines');
const { cleaningSummaryOf } = require('../composedCleaning');
const { SALE_FIGURES, saleFiguresOfContext } = require('./storedSaleFigures');

// The engine's own estimate of the tax, and the amount the platform stated it withheld (null when none): the two figures the
// fiche prints and the report of the platform's tax reads.
const originalTouristTax = (touristTaxBreakdown) => Number(touristTaxBreakdown.touristTaxTotal || 0);
// The platform's own part of the tax when it remits it: the tax of the party it SOLD (platform-added-guests-tourist-tax rule 3, round 3 tourist-tax-d6)
// whenever the added-guests block ran, collected complement or not; the live party's tax less the added tax otherwise.
const platformPartEstimateOf = (ctx) => (ctx.touristTaxSoldPartyTotal != null
  ? Number(ctx.touristTaxSoldPartyTotal)
  : Math.max(0, originalTouristTax(ctx.touristTaxBreakdown) - Number(ctx.touristTaxAddedGuestsAmount || 0)));
const withheldTouristTax = ({ withheldTouristTaxEntered, withheldTouristTaxInBrut }) => (withheldTouristTaxEntered ? withheldTouristTaxInBrut : null);

// The snapshot key of a line's free units: the article, and on a composed stay the property it is sold on (multi-property-stays rule 17).
const freeUnitsKeyOf = (line) => {
  if (line.stayWide) return `stay:${line.optionId}`;
  return line.propertyId != null ? `${line.propertyId}:${line.optionId}` : String(line.optionId);
};

// The net total of the cancellation-insurance lines (null without one; one per property on a composed stay): their sold price less their part of the stay discount.
function insuredLineTotalOf({ finalOptionLines, optionsById, stayDiscountShares }) {
  const shares = (stayDiscountShares && stayDiscountShares.optionLineShareCents) || [];
  let total = null;
  (finalOptionLines || []).forEach((line, index) => {
    const option = optionsById && optionsById.get(Number(line.optionId));
    if (!line.processorPriced && !(option && Number(option.isCancellationInsurance || 0) === 1)) return;
    total = roundMoney((total || 0) + Number(line.totalPrice || 0) - (shares[index] || 0) / 100);
  });
  return total;
}

function shape(ctx) {
  const {
    accommodationAdjustedPrice, accommodationDiscountShareCents, accommodationDeltaAmount, accommodationDeltaType, accommodationDiscountAmount,
    accommodationNetPrice, accommodationPreArrival, accommodationVatAmount, acompteCommissionAmount,
    autoComplementAmount, autoDepositAmount, balanceDueDate, baseAccommodationAdjustedPrice,
    baseAccommodationPrice, cancellationInsuranceBase, changeover, channel, complementCollectedExcess,
    complementDetailLines, complementSplit, consumedMap, degressiveSaving, depositDueDate, discountAmount,
    endOfStayComplementAutoTotal, endOfStayComplementTotal, engineFinalPrice, extraGuestCalc,
    extraGuestComplementCount, extraGuestComplementOriginal, extraGuestComplementSurcharge, extraGuestCount,
    extraGuestInBrutSurcharge, extraGuestPriceUnit, extraGuestSurcharge, extraGuestSurchargeOriginal,
    extraGuestUnitPrice, finalOptionLines, finalPrice, forcedItemsTotal, freezeTouristTax, freshUnpricedNights,
    frozenTouristTaxAt, grantedFreeUnitsFor, includedGuests, isExtraGuestSurchargeOffered,
    isTouristTaxCollectedOnArrival, isTouristTaxForcedToComplement, isTouristTaxOfferedByPlatform,
    isTouristTaxRemittedByOwnerFlag, lockedTariff, maxNightsBreached, maxNightsRules, mergedNightly,
    midStayLinesWithExcess, midStayRemainingDue, midStaySettledAll, midStayTotal, minNightsBreached, noteCreditCuts,
    minNightsRules, nightlyBreakdown, nights, typedDiscountPercent, insuranceVat, optionsNetPrice, optionsTotal,
    optionsVatAmount, overCollectedTtc, persons, platformCommissionAmount, platformGrossPin,
    platformIsNonDirect, platformNetReceivedAmount, platformPaidAdults, platformTakesDeposit, preArrivalAmount,
    priceOverridden, property, rawComplement, requiredMaxNights, requiredMinNights, resolvedArrivalReduction,
    resolvedArrivalTip, resolvedBalanceAmount, resolvedComplementAmount, resolvedDepositAmount,
    resolvedPlatformPaidGuests, resolvedPlatformPaidOccupants, resolvedRefundsTotal, resourceLines, preArrivalOptionsResources,
    resourcesNetPrice, resourcesTotal, resourcesVatAmount, rules, sejourNetTotal, settings, soldGrantMap, subtotal,
    taxAccommodationPaid, taxBaseAccommodation, taxBaseBeforeDeduction, totalNetPrice, totalPlatformCommission,
    totalPrice, totalStayPrice, totalVatAmount, touristTaxAddedGuestsAdults, touristTaxAddedGuestsAmount,
    touristTaxBreakdown, touristTaxBrutInconsistent, touristTaxIncludedInRateDeduction,
    touristTaxReversedByPlatform, touristTaxTotal, vatPercentageAccommodation, vatPercentageOptions,
    vatPercentageResources, vatRegime, withheldTouristTaxEntered, withheldTouristTaxInBrut, composedStay, composedTax, optionsByProperty, stayWide,
    stayDiscount, stayDiscountError,
  } = ctx;

  const platformPartEstimate = platformPartEstimateOf(ctx);
  const quote = {
    property,
    nights,
    nightlyBreakdown,
    requiredMinNights,
    minNightsRules,
    minNightsBreached,
    // specs/pricing/tariff-recipes.md §3.4 rule 20bis — maximum stay, mirror of the minimum.
    requiredMaxNights,
    maxNightsRules,
    maxNightsBreached,
    // Rule 59 — named whether or not the night is locked: a stay saved on the default price keeps it
    // in its lock, and the fiche must keep saying that no season covers it.
    unpricedNights: freshUnpricedNights,
    // What the degressive nights save against the full nightly price (0 without a progressive season).
    degressiveSaving: Number(degressiveSaving || 0),
    changeoverBreached: changeover.breached,
    changeoverArrivalBreached: changeover.arrivalBreached,
    changeoverDepartureBreached: changeover.departureBreached,
    requiredArrivalWeekday: changeover.requiredArrivalWeekday,
    requiredDepartureWeekday: changeover.requiredDepartureWeekday,
    requiredArrivalDayLabel: changeover.requiredArrivalDayLabel,
    requiredDepartureDayLabel: changeover.requiredDepartureDayLabel,
    persons,
    totalPrice: roundMoney(totalPrice),
    baseAccommodationPrice: roundMoney(baseAccommodationPrice),
    includedGuests,
    extraGuestUnitPrice,
    // specs/pricing/tariff-recipes.md §3.6 — the unit + Σ of per-night ratios (e.g. 2,4 for a 3-night
    // stay at 1 + 0,7 + 0,7) so the client renders « 27 €/nuit × 2 pers. × 3 nuits » without math.
    extraGuestPriceUnit,
    extraGuestNightlyRatioTotal: extraGuestCalc.ratioTotal,
    // Tiered supplement: the phrased rule, so the summary shows « 15,00 € la 1ʳᵉ nuit, puis 8,00
    // €/nuit » instead of a single unit price that no night actually costs. `netPrice` (the channel
    // net pivot stored beside each band) is STRIPPED: margin targets stay server-side and never
    // reach a fiche or a public quote payload.
    extraGuestTiers: extraGuestCalc.tiers
      ? extraGuestCalc.tiers.map((t) => ({ fromNight: t.fromNight, price: t.price }))
      : null,
    extraGuestTiersLabel: extraGuestCalc.label || null,
    extraGuestCount,
    extraGuestSurchargeOffered: isExtraGuestSurchargeOffered,
    extraGuestSurchargeOriginal,
    extraGuestSurcharge,
    extraGuestInBrutCount: extraGuestCount - extraGuestComplementCount,
    extraGuestInBrutSurcharge,
    extraGuestComplementCount,
    extraGuestComplementOriginal,
    extraGuestComplementSurcharge,
    platformPaidGuests: resolvedPlatformPaidGuests,
    optionsTotal,
    resourcesTotal,
    subtotal,
    discountPercent: typedDiscountPercent,
    discountAmount,
    finalPrice,
    engineFinalPrice,
    priceOverridden,
    depositAmount: resolvedDepositAmount,
    // specs/payments/reservation-payment-ledger.md rule 16 — the percentage acompte, so the ledger can say
    // « Montant fixé · calcul auto X » under a frozen one without computing it.
    autoDepositAmount,
    balanceAmount: resolvedBalanceAmount,
    complementAmount: resolvedComplementAmount,
    // Rule 104 (loop t5 S5-2) — what the credit of a paid line's freed money took off each of these three buckets (`pinSaleDelta` reads it);
    // only on a quote that holds such a credit, so every other quote stays the one it was, key for key (rule 4).
    ...(Object.values(noteCreditCuts || {}).some((cut) => cut > 0) ? { noteCreditCuts } : {}),
    overCollectedTtc,
    complementCollectedExcessTtc: complementCollectedExcess,
    // What the complement carries on its own (forced lines + tax + the gap), whatever was collected or adjusted.
    complementRoutedAmount: rawComplement,
    // specs/sas/adjustable-complement-amounts.md §3.6 — what the engine produces on its own, so the fiche
    // can print « Calcul auto (X €) » under the adjustment field and ventilate the adjusted amount
    // over the postes the auto complement is actually made of.
    complementAmountAuto: autoComplementAmount,
    complementDetailLines,
    endOfStayComplementAutoTotal,
    depositDueDate,
    balanceDueDate,
    baseAccommodationAdjustedPrice,
    ...touristTaxBreakdown,
    touristTaxOriginalTotal: originalTouristTax(touristTaxBreakdown),
    touristTaxTotal,
    // specs/pricing/tariff-recipes.md §3.2 rule 12bis — the tariff context this quote was built with,
    // ready to be stored on the reservation so a later edit replays it instead of today's recipe.
    tariffSnapshot: {
      includedGuests,
      extraGuestPrice: extraGuestUnitPrice,
      extraGuestPriceUnit,
      // `[]` = sold without tiers, an explicit answer; `null` only survives in snapshots written
      // before the 2026-10-27 spec review, and replays as « no tiers » too (rule 12ter backfill).
      // A replay stores the table it replayed, verbatim (rule 67): the engine priced with it, and a
      // legacy `null` is how the operator still finds the stays sold before the fix.
      extraGuestTiers: lockedTariff
        ? (lockedTariff.extraGuestTiers ?? null)
        : (extraGuestCalc.tiers || []),
      // Rule 58 — the season each night was sold under, for the per-night supplement.
      extraGuestNights: extraGuestPriceUnit === 'per_night'
        ? Object.fromEntries(nightlyBreakdown.map((night) => {
          const date = String(night.date);
          const sold = lockedTariff?.extraGuestNights && mergedNightly.lockedDates.has(date)
            ? lockedTariff.extraGuestNights[date]
            : null;
          if (sold) return [date, sold];
          const live = extraGuestNightSeason(rules, date, extraGuestUnitPrice);
          return [date, { base: live.nightlyBase, unit: live.seasonUnit }];
        }))
        : null,
      // Rule 66 — consumed by the lines this quote stores (the add-back of the next save)…
      freeUnitsByOption: Object.fromEntries(
        finalOptionLines
          .filter((line) => line && Number(line.freeUnits || 0) > 0)
          .map((line) => [freeUnitsKeyOf(line), Number(line.freeUnits)]),
      ),
      // …and granted: every grant the stay ever had, kept when its line goes, plus the lines it holds.
      grantedFreeUnitsByOption: {
        ...(soldGrantMap || (lockedTariff ? consumedMap : {})),
        ...Object.fromEntries(
          finalOptionLines
            .filter((line) => line && line.optionId != null)
            .map((line) => [freeUnitsKeyOf(line), grantedFreeUnitsFor(line.optionId, line.stayWide ? 'stay' : line.propertyId)]),
        ),
      },
    },
    // specs/tourist-tax/tourist-tax-included-services-deduction.md §4.3 — the accommodation the tax is computed
    // on, plus the two halves it comes from, so the summary can render « Base : X − Y de prestations
    // comprises » without subtracting them back (wrong whenever the base was floored at 0).
    touristTaxBaseAccommodation: taxBaseAccommodation,
    // On a pinned brut the base starts from what the guest paid (the brut less the extras and the
    // supplement it carries), not from the tariff: the caption must name the figure actually used
    // (tourist-tax-included-services-deduction.md rule 17, spec review 2026-10-27).
    touristTaxBaseBeforeDeduction: platformGrossPin != null
      ? roundMoney(Math.max(0, taxAccommodationPaid - extraGuestInBrutSurcharge))
      : taxBaseBeforeDeduction,
    touristTaxIncludedInRateDeduction,
    // specs/tourist-tax/tourist-tax-list-readable-columns.md rule 5 — the nights the guest paid, TTC: on a pinned brut, the brut less
    // the platform-billed extras and the extra-guest supplement — never the tax a reversing platform paid, which the percentage
    // base (`touristTaxBaseBeforeDeduction`) keeps; elsewhere the nights after their discounts.
    stayAccommodationPaid: platformGrossPin != null
      ? roundMoney(Math.max(0, platformGrossPin - Number(preArrivalOptionsResources || 0) - Number(extraGuestInBrutSurcharge || 0)))
      : taxBaseBeforeDeduction,
    // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md — the accommodation the guest paid before
    // the two deductions (rules 2-3), whether the fiche is frozen (rule 12), and the inconsistent-brut
    // flag (rule 16). The fiche and the declaration render them; neither recomputes anything.
    touristTaxAccommodationPaid: taxAccommodationPaid,
    touristTaxFrozen: Boolean(freezeTouristTax),
    touristTaxFrozenAt: freezeTouristTax ? (frozenTouristTaxAt || null) : null,
    touristTaxBrutInconsistent,
    touristTaxOfferedByPlatform: isTouristTaxOfferedByPlatform,
    touristTaxRemittedByOwner: isTouristTaxRemittedByOwnerFlag,
    touristTaxCollectedOnArrival: isTouristTaxCollectedOnArrival,
    // Case 1: the platform collects the tax from the guest then reverses it to us at settlement → it's
    // charged in the BALANCE (not offered, not collected at arrival) and WE declare/remit it. Drives
    // the dedicated PricingSummary caption.
    touristTaxReversedByPlatform,
    touristTaxInComplement: isTouristTaxForcedToComplement,
    // specs/tourist-tax/platform-added-guests-tourist-tax.md §4.3.
    touristTaxAddedGuestsAmount,
    touristTaxAddedGuestsAdults,
    platformPaidAdults: platformGrossPin != null && platformPaidAdults != null ? Number(platformPaidAdults) : null,
    platformPaidOccupants: platformGrossPin != null && platformPaidAdults != null ? resolvedPlatformPaidOccupants : null,
    forcedItemsTotal,
    // specs/sas/mid-stay-extras-to-end-of-stay-complement.md — what was sold during the stay: the total
    // the engine carved out of the other buckets, and the ready-to-store end-of-stay detail lines.
    midStayExtrasTotal: midStayTotal,
    midStayExtrasLines: midStayLinesWithExcess,
    // specs/sas/mid-stay-notes.md — already collected through a note vs still due at check-out.
    midStaySettledTotal: midStaySettledAll,
    midStayRemainingTotal: midStayRemainingDue,
    endOfStayComplementTotal,
    // specs/payments/reservation-refunds.md — surfaced so the fiche can show the « Remboursements » line.
    refundsTotal: resolvedRefundsTotal,
    // Echoed so the summary can print its own row for each, like « Remboursements » above.
    arrivalPaymentReduction: resolvedArrivalReduction,
    arrivalPaymentTip: resolvedArrivalTip,
    complementSplit,
    preArrivalAmount,
    // specs/tourist-tax/tourist-tax-on-solde.md — accommodation-only pre-arrival (no tax); the contribs capture uses
    // it so the acompte's tourist-tax contribution is 0 (the whole tax is credited on the solde entry).
    accommodationPreArrival,
    // Assiette of a `percent_of_stay` option (specs/payments/cancellation-insurance.md §3.1 rule 3). Returned
    // so the public quote can price the insurance PREVIEW with the same helper as the billed line.
    cancellationInsuranceBase,
    // What the guest really pays once every discount is off, for the insurer (specs/payments/cancellation-insurance.md rule 30): the accommodation, the insurance
    // line excluded, is the amount declared and the base of the premium; the line is what the guest owes for it (a stay discount keeps a sold line's price and shares).
    cancellationInsuredAmount: roundMoney(Math.max(0, Number(cancellationInsuranceBase || 0) - Number(accommodationDiscountShareCents || 0) / 100
      - Number(stayDiscount && stayDiscount.shares ? stayDiscount.shares.accommodation : 0))),
    cancellationInsuredLineTotal: insuredLineTotalOf(ctx),
    // specs/plugins/meetch-cancellation-insurance.md rule 31 — the whole booking a processor may insure instead: accommodation, options and resources net of
    // every discount, without the insurance line(s) (never circular), the tourist tax nor the caution.
    cancellationInsuredBookingAmount: roundMoney(Math.max(0, Number(finalPrice || 0) - Number(insuredLineTotalOf(ctx) || 0))),
    totalStayPrice,
    // specs/platforms/fiche-total-sejour-net-of-commission.md — the « total du séjour » shown on the fiche
    // (and, later, in the finance displays) = net perçu + compléments. Net of the platform commission.
    sejourNetTotal,
    // specs/platforms/platform-commission-line.md — operator-entered platform commission + the resulting net
    // for the « total séjour − commission = net perçu » summary block. Commission 0 (direct / none) →
    // platformNetReceivedAmount null, the summary shows the single « Total du séjour TTC » line.
    platformCommissionAmount,
    // specs/platforms/platform-per-echeance-commission.md — the acompte commission + the total (acompte + solde).
    acompteCommissionAmount,
    totalPlatformCommission,
    platformNetReceivedAmount,
    // specs/platforms/platform-deposit-toggle.md — echo whether THIS platform takes an acompte, so the fiche
    // shows the acompte block (vs the « pas d'acompte » message) for a platform reservation.
    platformTakesDeposit: platformIsNonDirect && Boolean(platformTakesDeposit),
    // specs/plugins/plugins-phase-p-productisation.md rule 45 — whether this stay is a platform SALE (a channel
    // counted as direct is not), so the fiche never decides it from the platform's name.
    platformSale: channel.platformSale,
    // specs/platforms/platform-payment-entry.md — echo the brut (pins finalPrice) so the client repopulates the field.
    platformGrossAmount: platformGrossPin,
    // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 9 — the amount actually withheld, or
    // null when the box is empty / the mode isn't « collecte ET reverse ». Distinct from
    // `touristTaxOriginalTotal`, which stays the engine's OWN estimate: the fiche displays the
    // withheld one and falls back to the estimate, « Reprendre le calcul » offers the estimate.
    platformTouristTaxWithheld: withheldTouristTax({ withheldTouristTaxEntered, withheldTouristTaxInBrut }),
    // The platform's own part of the tax, as the fiche prints it struck: what it withheld, else our estimate of the party it sold
    // (the guests added since are ours, in the complement — platform-added-guests-tourist-tax rule 3). Null when the platform is not the one remitting.
    touristTaxPlatformAmount: isTouristTaxOfferedByPlatform
      ? Math.round(100 * (withheldTouristTax({ withheldTouristTaxEntered, withheldTouristTaxInBrut })
        ?? platformPartEstimate)) / 100
      : null,
    // The engine's estimate of the party the platform sold, whatever the box holds: what « Reprendre le calcul » offers
    // and what the payout check reads (the stated withheld amount above is never an estimate).
    touristTaxPlatformEstimate: isTouristTaxOfferedByPlatform
      ? Math.round(100 * platformPartEstimate) / 100
      : null,
    defaultCheckIn: settings.stayClock.defaultCheckIn || '15:00',
    defaultCheckOut: settings.stayClock.defaultCheckOut || '10:00',
    optionLines: finalOptionLines,
    resourceLines,
    // VAT breakdown (all prices are TTC)
    vatPercentageAccommodation,
    vatPercentageOptions,
    vatPercentageResources,
    vatRegime,
    accommodationAdjustedPrice,
    accommodationDiscountAmount,
    accommodationDeltaAmount,
    accommodationDeltaType,
    accommodationNetPrice,
    accommodationVatAmount,
    optionsNetPrice,
    optionsVatAmount,
    // Cancellation-insurance rule 36 — the two parts of the processor-priced line, cut apart (null without one): read by the recap by rate.
    ...(insuranceVat ? { insuranceVat } : {}),
    resourcesNetPrice,
    resourcesVatAmount,
    totalNetPrice,
    totalVatAmount,
  };
  // specs/devis/devis-discount-line.md rules 1, 5, 10 — the stay discount line and its refusal ride the quote only when the stay carries one: every
  // other quote keeps exactly its keys.
  if (stayDiscount) quote.stayDiscount = stayDiscount;
  if (stayDiscountError) quote.stayDiscountError = stayDiscountError;
  // specs/design-system/ui-review-2026-10-19-operations.md rule 10 — the figure the fiche's total bar leads with.
  // specs/reservations/domain-privatization.md rule 16 — the composition detail rides the quote only when a plugin composed the stay: every other quote
  // keeps exactly its keys.
  if (composedStay) {
    // Composed-stay-solo-parity rule 4 — the composition as the tax step re-quoted it under a stay discount, else the composer's own.
    quote.composition = composedTax ? composedTax.composition : composedStay.composition;
    // Rule 18 — the merged « Ménage » line of the summary, decided here (the client renders it).
    const cleaning = cleaningSummaryOf({ optionLines: finalOptionLines, optionsByProperty, groups: quote.composition && quote.composition.optionGroups });
    if (cleaning) quote.composedCleaning = cleaning;
    // Composed-stay-shared-options rules 3-8 — the stay-wide catalogue the fiche's « Options du séjour » card renders: priced, free units summed, the client sums nothing.
    if (stayWide) quote.composedStayOptions = stayWide.group;
  }
  quote.headline = quoteHeadline(quote, { isPlatform: channel.platformSale });
  quote.summaryCascade = summaryCascade(quote);
  return quote;
}

// The finished quote of a stay with no night (specs/pricing/pricing-components.md §3 rule 4): the nights step halts the run, the
// short quote is shaped here from what the loader and the settings gave.
function haltedQuote({ property, settings, vatRate, vatRegime }) {
  return {
    property,
    nights: 0,
    nightlyBreakdown: [],
    requiredMinNights: 1,
    minNightsRules: [],
    minNightsBreached: false,
    requiredMaxNights: null,
    maxNightsRules: [],
    maxNightsBreached: false,
    unpricedNights: [],
    persons: 0,
    totalPrice: 0,
    optionsTotal: 0,
    resourcesTotal: 0,
    subtotal: 0,
    discountAmount: 0,
    finalPrice: 0,
    engineFinalPrice: 0,
    priceOverridden: false,
    depositAmount: 0,
    balanceAmount: 0,
    complementAmount: 0,
    complementAmountAuto: 0,
    depositDueDate: null,
    balanceDueDate: null,
    touristTaxRate: Number(settings.touristTax.perPersonNight || 0),
    touristTaxTotal: 0,
    totalStayPrice: 0,
    defaultCheckIn: settings.stayClock.defaultCheckIn || '15:00',
    defaultCheckOut: settings.stayClock.defaultCheckOut || '10:00',
    optionLines: [],
    resourceLines: [],
    vatPercentageAccommodation: vatRate,
    vatPercentageOptions: vatRate,
    vatPercentageResources: vatRate,
    vatRegime,
    accommodationNetPrice: 0,
    accommodationVatAmount: 0,
    optionsNetPrice: 0,
    optionsVatAmount: 0,
    resourcesNetPrice: 0,
    resourcesVatAmount: 0,
    totalNetPrice: 0,
    totalVatAmount: 0,
  };
}

// `sale` (rules 8, 9, 54): the stay is not edited, a line is sold on it by the seller it names (`fiche`, `sas`, `shop`) — that seller's sale
// pipeline, the nights, the extra guests and the tax read as stored (`stored`: the stay's records, `storedSaleFigures`). A sale naming no
// known seller is refused rather than priced as a stay edit. The quote carries the records it was priced with (rule 8), for the save to
// store: under a symbol, so no reader of the quote's keys sees them.
function compose(input, { sale = null, stored = null } = {}) {
  const pipeline = sale ? salePipelineOf(sale) : stayQuote;
  if (!pipeline) throw new Error(`SALE_PIPELINE_UNKNOWN ${sale}`);
  const ctx = pipeline(sale ? { input, storedSaleFigures: stored || null } : { input });
  if (ctx.halt) return haltedQuote(ctx);
  const quote = shape(ctx);
  quote[SALE_FIGURES] = saleFiguresOfContext(ctx);
  return quote;
}

// The two tax figures of a stay, from the TOURIST TAX slice alone (a stay with no night has none: the halted quote carries neither).
function touristTaxFigure(input) {
  const ctx = touristTaxSlice({ input });
  if (ctx.halt) return {};
  return {
    touristTaxOriginalTotal: originalTouristTax(ctx.touristTaxBreakdown),
    platformTouristTaxWithheld: withheldTouristTax(ctx),
    reversedTouristTaxInBrut: ctx.reversedTouristTaxInBrut,
    touristTaxSoldPartyTotal: ctx.touristTaxSoldPartyTotal == null ? null : Number(ctx.touristTaxSoldPartyTotal),
  };
}

module.exports = { compose, shape, touristTaxFigure };
