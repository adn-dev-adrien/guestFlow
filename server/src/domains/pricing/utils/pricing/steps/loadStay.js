/**
 * STEP loadStay — LOADER (specs/pricing/pricing-components.md §3 rule 52).
 *
 * Spreads the engine input (with what the loader read, `models/pricingInputModel.js`) into the context and
 * derives the stay's party and channel.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { isDirectChannel } = require('../../../../catalogue/utils/platformNameFormat');
const { saleChannel } = require('../../../../catalogue/utils/saleChannel');
const { dynamicInsurance } = require('../../../../catalogue/utils/insuranceProcessorState');

const step = {
  id: 'loadStay',
  requires: ['input'],
  provides: [
    'property', 'vatRegime', 'vatRate', 'rules', 'optionsById', 'resourcesById', 'defaultOfferedOptionIds',
    'settings', 'families', 'billableBabyBeds', 'paymentLedger', 'startDate', 'endDate', 'checkInTime', 'checkOutTime',
    'adults', 'children', 'teens', 'babies', 'babyBeds', 'bookingId', 'discountPercent', 'customPrice',
    'selectedOptions', 'customOptions', 'selectedResources', 'depositPaid', 'balancePaid', 'complementPaid',
    'depositAmount', 'balanceAmount', 'complementAmount', 'offeredOptionIds', 'extraGuestSurchargeOffered',
    'lockedOptionUnits', 'lockedResourceUnits', 'lockedNightlyBreakdown', 'lockedTariff', 'lockedOptionLines',
    'lockedResourceLines', 'platform', 'depositDisabled', 'depositAmountOverride', 'complementAmountOverride',
    'touristTaxInComplement', 'autoOptionsInComplement', 'freezeTouristTax', 'paidSoldeCaptured', 'paidSoldeTaxTtc', 'paidTaxHeld', 'gapContribs',
    'frozenTouristTaxTotal', 'frozenTouristTaxRate', 'frozenTouristTaxBaseHt', 'frozenTouristTaxOccupants',
    'frozenTouristTaxAt', 'platformCommissionAmountInput', 'acompteCommissionAmountInput', 'platformTakesDeposit',
    'platformPayoutDueDays', 'platformGrossAmountInput', 'platformPaidAdults', 'platformPaidOccupants', 'soldPartyAdults', 'soldPartyOccupants',
    'storedTouristTaxAddedGuests', 'storedTouristTaxAddedGuestsAdults', 'storedTouristTaxSoldParty', 'platformPaidGuests',
    'platformTouristTaxAmountInput', 'planningCardAsQuantity', 'endOfStaySasAmount', 'endOfStaySasAmountAuto',
    'endOfStayComplementSettled', 'frozenMidStayLines', 'midStaySettledNotes', 'refundsTotal',
    'platformPenaltyAmount', 'arrivalPaymentReduction', 'arrivalPaymentTip', 'complementDeferredToCheckout',
    'complementCollected', 'quoteKind', 'validUntil', 'devisPromise', 'cancellationInsurancePriceOverride', 'cancellationInsuranceSplit', 'cancellationInsuranceExempt',
    'channel', 'isDirectBooking', 'persons', 'discountTarget', 'discountFixedAmount', 'stayDiscountRequest', 'lineFacts', 'refundedNoteCredit',
    'refundedStayCredit', 'complementClaims', 'refundedComplementCredit',
    'complementCreditPhantom', 'composedStay', 'optionsByProperty', 'defaultOfferedByProperty', 'stayWide',
    'earlyArrivalDueTime', 'lateDepartureDueTime', 'equipmentSessions',
  ],
  apply(ctx) {
    const {
      property,
      vatRegime,
      vatRate,
      rules,
      optionsById,
      resourcesById,
      defaultOfferedOptionIds,
      settings,
      families,
      billableBabyBeds,
      paymentLedger,
      startDate,
      endDate,
      checkInTime,
      checkOutTime,
      adults,
      children,
      teens,
      babies,
      // specs/options/baby-bed-supplement.md — the cots entered on the booking. They are NOT guests (babies are
      // already counted apart) : they drive one derived option line, `price × babyBeds` for the stay.
      babyBeds,
      // The SAVED booking this quote is for (a reservation OR a devis — same table), absent on a booking
      // that does not exist yet. Read by the baby-bed rule only, to leave every booking taken before the
      // supplement existed strictly untouched (specs/options/baby-bed-supplement.md §3.3).
      bookingId,
      discountPercent,
      customPrice,
      selectedOptions,
      customOptions,
      selectedResources,
      depositPaid,
      balancePaid,
      complementPaid,
      depositAmount,
      balanceAmount,
      complementAmount,
      offeredOptionIds,
      extraGuestSurchargeOffered,
      lockedOptionUnits,
      lockedResourceUnits,
      lockedNightlyBreakdown,
      lockedTariff = null,
      lockedOptionLines,
      lockedResourceLines,
      platform,
      // Admin opt-out of the deposit/balance split (see specs/payments/disable-deposit-per-reservation.md).
      // When truthy, the engine forces depositAmount=0 and lets the balance absorb the whole
      // pre-arrival total — survives every recompute as long as the caller keeps passing it.
      depositDisabled,
      // Operator-set manual deposit (specs/payments/editable-deposit-amount.md). NULL/''/undefined = automatic
      // (percentage of pre-arrival). When a number is provided, the engine freezes the deposit at that
      // value (clamped to [0, preArrival]) and lets the balance absorb the rest — so a later tariff
      // change grows the solde, never the acompte. Direct + non-disabled + not-yet-paid only; the
      // platform / depositDisabled / paid branches keep precedence over it.
      depositAmountOverride,
      // Operator-set complement (specs/sas/adjustable-complement-amounts.md §3.2). NULL/''/undefined =
      // automatic. A value wins over EVERY branch below, frozen bucket included: the whole point is to
      // correct an amount that was announced — and therefore collected — wrong.
      complementAmountOverride,
      // Per-item routing to Complément (spec force-item-to-complement.md). When 1, the tax bypasses
      // the auto deposit/balance split and lands 100 % in the complément bucket. `selectedOptions[i]
      // .inComplement` / `selectedResources[i].inComplement` / `customOptions[i].inComplement` drive
      // the same routing per line.
      touristTaxInComplement,
      // Override list (array of optionId) for auto-options (early check-in, late check-out, ...).
      // Auto-options are not part of `selectedOptions` (the engine derives them from
      // `option.autoEnabled = 1`), so their `inComplement` flag travels through this parallel
      // signal. The client builds it from a dedicated form field; on load, it's hydrated by
      // reading the auto-options that already have `inComplement = 1` in `reservation_options`.
      autoOptionsInComplement,
      // specs/guest-app/guest-app-arrival-time.md rule 16 — the hour an early-arrival surcharge was paid or became due for: the early option is billed on the
      // earlier of it and `checkInTime`, which stays the real hour (the loader reads the stored one when the caller names none).
      earlyArrivalDueTime = null,
      // specs/guest-app/guest-app-early-late-booking.md rule 16 — the same for the late departure: billed on the later of this hour and `checkOutTime`.
      lateDepartureDueTime = null,
      // specs/tourist-tax/tourist-tax-freeze-past-with-refresh.md — when truthy, the tourist tax AMOUNT is frozen to
      // the provided `frozenTouristTaxTotal` / `frozenTouristTaxRate` (the reservation's stored values)
      // instead of being recomputed from current property settings. Used for PAST reservations so a later
      // commune-rate / nightly-price change never silently rewrites an already-declared tax. The routing
      // (offered / balance / complément) still applies to that frozen amount.
      freezeTouristTax,
      // specs/sas/mid-stay-extras-to-end-of-stay-complement.md rule 20, reading of 2026-11-05 (D9) — the solde's contribs are
      // captured: proof the buckets agreed when it was paid (scheduleQuoteInputs).
      paidSoldeCaptured = false,
      // The tourist tax the paid solde (and acompte) collected, from the captured contribs: null when they were not captured.
      paidSoldeTaxTtc = null,
      // The tax a paid solde holds and the party and nights it was for (tourist-tax-matches rule 22): a fall under 1 € with nobody fewer keeps it. Null while none.
      paidTaxHeld = null,
      // What the acompte and the solde captured of the accommodation and of the tax (arrival-complement-gap-lines rule 1): null while nothing is captured.
      gapContribs = null,
      // The party the paid solde was for (platform-added-guests-tourist-tax rule 3): null while no solde is paid.
      soldPartyAdults = null,
      soldPartyOccupants = null,
      frozenTouristTaxTotal,
      frozenTouristTaxRate,
      // specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 12 — the base (HT, whole stay), the
      // divisor and the €/adulte/nuit the frozen amount was computed with, stored alongside it. The
      // fiche and the declaration render these, so a frozen line reproduces its own amount in the
      // office's form instead of showing a base recomputed under whatever rule is current.
      frozenTouristTaxBaseHt,
      frozenTouristTaxOccupants,
      frozenTouristTaxAt,
      // specs/platforms/platform-commission-line.md + platform-per-echeance-commission.md — the platform commission on
      // the SOLDE, operator-entered (€, TTC). Non-direct only. Books on the platform account on the balance
      // entry; the acompte has its own `acompteCommissionAmount` below.
      platformCommissionAmount: platformCommissionAmountInput,
      // specs/platforms/platform-per-echeance-commission.md — the platform commission on the ACOMPTE (€, TTC), operator-
      // entered. Books on the platform account on the deposit entry. Net perçu = total − (acompte + solde).
      acompteCommissionAmount: acompteCommissionAmountInput,
      // specs/platforms/platform-deposit-toggle.md — GLOBAL per-platform "takes an acompte?" flag (the controller
      // resolves it from the platforms table by name). Falsy (default) → the platform keeps the legacy
      // single-payment behaviour (deposit=0, all in the solde). Truthy → the platform's reservations use the
      // normal acompte/solde split of the GROSS pre-arrival.
      platformTakesDeposit,
      // specs/platforms/platform-payout-due-date.md — GLOBAL per-platform payout delay in days (the controller
      // resolves it from the platforms table by name, same as the flag above). Drives the solde deadline
      // of a NON-direct reservation: `balanceDueDate = endDate + platformPayoutDueDays`. Ignored on an
      // own channel (direct / Lodgify), which keeps the J-30 rule.
      platformPayoutDueDays,
      // specs/platforms/platform-payment-entry.md — the gross the guest paid the platform. When set on a non-direct
      // reservation it PINS the total séjour: finalPrice = platformGrossAmount, the accommodation absorbing
      // the remainder (brut − options − resources − extra-guest). Empty / direct → normal pricing.
      platformGrossAmount: platformGrossAmountInput,
      // specs/tourist-tax/platform-added-guests-tourist-tax.md rules 1, 7 — the adults the platform billed (server-owned)
      // and the added tax as last stored, which a collected complement or a frozen total already contains.
      platformPaidAdults,
      platformPaidOccupants,
      storedTouristTaxAddedGuests,
      storedTouristTaxAddedGuestsAdults,
      storedTouristTaxSoldParty,
      // specs/platforms/platform-extra-guest-complement.md — the persons the platform billed (server-owned).
      platformPaidGuests = null,
      // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md — the tourist tax the platform withheld from
      // its payout and remits to the commune itself, as the PLATFORM computed it (€, operator-entered).
      // Only read alongside a brut on a platform in mode « collecte ET reverse ». Empty → the brut is
      // read tourist-tax-excluded, which is the pre-existing convention and every stored reservation.
      platformTouristTaxAmount: platformTouristTaxAmountInput,
      // specs/site/public-online-deposit.md → public-planning-options.md — the PUBLIC/site flow can't schedule
      // a planning-card option's slots, so the visitor's QUANTITY is what gets billed and the line stays
      // unscheduled. Since specs/options/unscheduled-card-option.md rule 4 this flag no longer decides whether
      // such a line EXISTS — every flow now bills an unplaced card option rather than dropping it — it
      // only carries the public portion cap + clamp (specs/site/site-meal-portions.md rule 3), which must
      // never apply to an operator.
      planningCardAsQuantity,
      // Σ of the end-of-stay detail lines the departure SAS owns (ménage, linge manquant, extincteur…),
      // i.e. the stored complement MINUS the mid-stay lines. Added back to expose the end-of-stay total.
      endOfStaySasAmount,
      endOfStaySasAmountAuto,
      // Once the end-of-stay complement is collected its amount is frozen: the mid-stay split stops
      // moving and the STORED lines are used instead of a fresh computation, so what was collected is
      // still carved out of the other buckets but never re-priced (§3.5).
      endOfStayComplementSettled,
      frozenMidStayLines,
      // specs/sas/mid-stay-notes.md §3.3 — the « notes en séjour » register: prestations already COLLECTED
      // during the stay. Deducted from the end-of-stay remainder, but still carved out of the frozen
      // pre-arrival buckets — money in the till never flows back into the acompte/solde/complément.
      midStaySettledNotes,
      // specs/payments/reservation-refunds.md §3.3 rule 17 — book-money already given back to the guest. The engine
      // only subtracts it from the displayed « total de séjour »: the sale, the échéances and the buckets
      // are deliberately untouched by a refund.
      refundsTotal = 0,
      // specs/accounting/reconciliation-assisted-matching.md rule 27 — what the platform kept on the payout besides its
      // commission: lowers « Vous percevez » exactly like a commission, without ever being one (read from the stored row).
      platformPenaltyAmount = 0,
      // specs/sas/arrival-payment-detail-and-adjustment.md rules 20-21 — the single arrival payment was made
      // for LESS than its buckets add up to (a réduction accordée on the accommodation) or for more (a
      // pourboire). Like a refund, the engine only moves the displayed « total du séjour » with it: no
      // bucket, no échéance and no price is re-derived, which is what keeps a settled schedule settled.
      arrivalPaymentReduction = 0,
      arrivalPaymentTip = 0,
      // specs/sas/defer-arrival-complement-to-checkout.md §3.3 rule 16 — the operator moved the arrival
      // complement to the door. Files it under « fin de séjour » in the split even before the stay starts.
      complementDeferredToCheckout = false,
      // Whether the arrival complement is collected, FOR THE SPLIT ONLY. The live preview of a stay whose arrival complement is
      // already collected now passes `complementPaid` and the collected `complementAmount` like the save does (frozen: what is
      // added afterwards reads in the end-of-stay complement); this value is the fallback for a caller that passes neither.
      complementCollected,
      // 'reservation' (default) | 'devis'. A devis takes `validUntil` as its acompte deadline (rule 5).
      kind: quoteKind = 'reservation',
      validUntil = null,
      // D23 (specs/payments/deposit-blocks-the-dates.md rule 19) — on a reservation converted from a devis: that devis's
      // start date and validity date, `{ startDate, validUntil }`. Null everywhere else.
      devisPromise = null,
      // specs/plugins/neat-cancellation-insurance-subscription.md §3.2 rule 13 — the Neat-derived guest price
      // of the cancellation insurance, for the WHOLE stay (premium + margin, euro-ceiled), resolved
      // asynchronously by the caller BEFORE invoking the engine. When a finite number, it replaces the
      // flagged option's catalogue tariff (unit price × 1, whatever the price type); the locked
      // snapshot of a sold line still wins over it. Null/absent → the catalogue tariff as before.
      cancellationInsurancePriceOverride = null,
      // cancellation-insurance rule 36 — what the processor says of its price: `{ premium, marginVatRate }`, the insurer's part of the whole-stay price and the VAT rate of the rest. Null: no split.
      cancellationInsuranceSplit = null,
    } = ctx.input;
    // specs/payments/cancellation-insurance.md rule 30: while a ready processor prices the insurance, its line is outside the stay discount (the processor prices the
    // net accommodation, the line is that price): one reading shared by the fiche, the devis, the runners and the site, in every pass of a quote.
    const cancellationInsuranceExempt = ctx.input.cancellationInsuranceExempt != null ? Boolean(ctx.input.cancellationInsuranceExempt) : dynamicInsurance();

    // Rules 16, 39, 58: the target of the stay discount (the stored default reads « Nuits »), a fixed amount in euros and the
    // facts of the stored lines (`{ [lineKey]: { discountCents, source, settledCents, soldAt, lineId } }`).
    const discountTarget = ['extras', 'all'].includes(ctx.input.discountTarget) ? ctx.input.discountTarget : 'nights';
    const discountFixedAmount = ctx.input.discountFixedAmount == null || ctx.input.discountFixedAmount === '' ? null : Number(ctx.input.discountFixedAmount);
    const lineFacts = ctx.input.lineFacts || {};
    // Devis-discount-line rule 1: the one stay discount `{ mode, value, label }` as typed (null: none). STAY DISCOUNT judges it.
    const stayDiscountRequest = ctx.input.stayDiscount || null;
    // Rule 110 (loop t7 B7-1) — the note money a refund on the trop-perçu already gave back (the settled `lineLowered` rows), in euros.
    const refundedNoteCredit = Math.max(0, Number(ctx.input.refundedNoteCredit) || 0);
    // Rule 121 (loop t9 B9-2) — the stay's own over-collected money a refund on the trop-perçu already gave back, in euros.
    const refundedStayCredit = Math.max(0, Number(ctx.input.refundedStayCredit) || 0);
    // Rule 116 reading (loop t9 B9-3) — a platform stay's collected arrival complement, per line, and what refunds gave back of it.
    const complementClaims = Array.isArray(ctx.input.complementClaims) ? ctx.input.complementClaims : null;
    const refundedComplementCredit = Math.max(0, Number(ctx.input.refundedComplementCredit) || 0);
    // Rule 122 (loop t9 S9-2) — the part of the open arrival complement the engine gives a sale that the stay does not store (a stay priced
    // before 4.2.0 the engine of today prices otherwise): no note credit lands on it. 0 outside a sale.
    // specs/reservations/domain-privatization.md rule 13 — what a plugin's stay composer made of this stay (utils/stayComposers.js), or null.
    const composedStay = ctx.input.composedStay || null;
    const complementCreditPhantom = Math.max(0, Number(ctx.input.complementCreditPhantom) || 0);

    const persons = (Number(adults || 1) || 1) + (Number(children || 0) || 0) + (Number(teens || 0) || 0);
    // Resolved here (the fuller platform routing lives further down) because the option lines above
    // need it for the included-units rule (specs/pricing/tariff-recipes.md §3.9 rule 52bis).
    const isDirectBooking = isDirectChannel(platform);
    // specs/plugins/plugins-phase-p-productisation.md rule 45 — the one reading of the channel every money
    // decision below shares.
    const channel = saleChannel(platform);

    return {
      ...ctx,
      acompteCommissionAmountInput, adults, arrivalPaymentReduction, arrivalPaymentTip, earlyArrivalDueTime, lateDepartureDueTime,
      autoOptionsInComplement, babies, babyBeds, balanceAmount, balancePaid, billableBabyBeds, bookingId,
      cancellationInsurancePriceOverride, cancellationInsuranceSplit, cancellationInsuranceExempt, channel, checkInTime, checkOutTime, children, complementAmount,
      complementAmountOverride, complementCollected, complementDeferredToCheckout, complementPaid,
      customOptions, customPrice, defaultOfferedOptionIds, depositAmount, depositAmountOverride,
      depositDisabled, depositPaid, devisPromise, discountPercent, endDate, endOfStayComplementSettled,
      endOfStaySasAmount, endOfStaySasAmountAuto, extraGuestSurchargeOffered, freezeTouristTax,
      frozenMidStayLines, frozenTouristTaxAt, frozenTouristTaxBaseHt, frozenTouristTaxOccupants,
      frozenTouristTaxRate, frozenTouristTaxTotal, isDirectBooking, lockedNightlyBreakdown,
      lockedOptionLines, lockedOptionUnits, lockedResourceLines, lockedResourceUnits, lockedTariff,
      midStaySettledNotes, offeredOptionIds, optionsById, paidSoldeCaptured, paidSoldeTaxTtc, paidTaxHeld, gapContribs, soldPartyAdults, soldPartyOccupants, paymentLedger, persons,
      planningCardAsQuantity, platform, platformCommissionAmountInput, platformGrossAmountInput,
      platformPaidAdults, platformPaidGuests, platformPaidOccupants, platformPayoutDueDays,
      platformPenaltyAmount, platformTakesDeposit, platformTouristTaxAmountInput,
      property, quoteKind, refundsTotal, resourcesById, rules, selectedOptions, selectedResources,
      families, settings, startDate, storedTouristTaxAddedGuests, storedTouristTaxAddedGuestsAdults, storedTouristTaxSoldParty, teens,
      touristTaxInComplement, validUntil, vatRate, vatRegime, discountTarget, discountFixedAmount, stayDiscountRequest, lineFacts,
      refundedNoteCredit, refundedStayCredit, complementClaims, refundedComplementCredit, complementCreditPhantom,
      composedStay,
      // Multi-property-stays rules 15, 17 — the catalogue and the included defaults of each property of a composed stay (null elsewhere).
      optionsByProperty: ctx.input.optionsByProperty || null,
      defaultOfferedByProperty: ctx.input.defaultOfferedByProperty || null,
      // Composed-stay-shared-options rule 3 — the stay-wide catalogue of a composed stay (`{ optionsById, timedIds, group }`), null elsewhere.
      stayWide: ctx.input.stayWide || null,
      // The units of the equipment article that the stay's sessions manage (specs/linen/bathrobe-stay-option.md rule 7bis), read by the loader.
      equipmentSessions: ctx.input.equipmentSessions || null,
    };
  },
};

module.exports = step;
