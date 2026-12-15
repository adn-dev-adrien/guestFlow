/**
 * STEP schedule — SCHEDULE (specs/pricing/pricing-components.md §3 rule 52).
 *
 * The acompte, the solde, their due dates and the complement amounts.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { planSchedule } = require('../schedule');
const { isDirectChannel } = require('../../../../catalogue/utils/platformNameFormat');

const step = {
  id: 'schedule',
  requires: [
    'balanceAmount', 'balancePaid', 'bookingId', 'channel', 'complementAmount', 'complementAmountOverride',
    'complementForcedItemsTotal', 'complementPaid', 'depositAmount', 'depositAmountOverride', 'depositDisabled',
    'depositPaid', 'devisPromise', 'endDate', 'endOfStayComplementSettled', 'endOfStaySasAmount',
    'endOfStaySasAmountAuto', 'finalPrice', 'forcedItemsTotal', 'isTouristTaxCollectedOnArrival', 'midStayExtras',
    'midStayRemainingTotal', 'midStaySettledNotes', 'midStaySettledTotal', 'midStayTotal', 'midStayUnforced',
    'paidSoldeCaptured', 'paidSoldeTaxTtc', 'paymentLedger', 'platform', 'platformGrossPin', 'platformPayoutDueDays',
    'platformTakesDeposit', 'quoteKind', 'settings', 'startDate', 'totalStayPrice', 'touristTaxAddedGuestsAmount',
    'touristTaxInComplement', 'touristTaxTotal', 'validUntil', 'clock', 'refundedStayCredit',
    'complementCreditPhantom',
  ],
  provides: [
    'accommodationPreArrival', 'autoComplementAmount', 'autoDepositAmount', 'balanceDueDate',
    'complementCollectedExcess', 'depositDueDate', 'endOfStayComplementAutoTotal', 'endOfStayComplementTotal',
    'installmentPlan', 'installmentRest', 'isTouristTaxForcedToComplement', 'midStayLinesWithExcess', 'midStayRemainingDue',
    'midStaySettledAll', 'noteCreditCuts', 'overCollectedTtc', 'planScheduled', 'platformIsNonDirect', 'preArrivalAmount',
    'rawComplement', 'resolvedBalanceAmount', 'resolvedComplementAmount', 'resolvedDepositAmount',
    'taxInComplement',
  ],
  apply(ctx) {
    const {
      balanceAmount, balancePaid, bookingId, channel, complementAmount, complementAmountOverride,
      complementForcedItemsTotal, complementPaid, depositAmount, depositAmountOverride, depositDisabled,
      depositPaid, devisPromise, endDate, endOfStayComplementSettled, endOfStaySasAmount,
      endOfStaySasAmountAuto, finalPrice, forcedItemsTotal, isTouristTaxCollectedOnArrival,
      midStayExtras, midStayRemainingTotal, midStaySettledNotes, midStaySettledTotal, midStayTotal,
      midStayUnforced, paidSoldeCaptured, paidSoldeTaxTtc, paymentLedger, platform, platformGrossPin,
      platformPayoutDueDays, platformTakesDeposit, quoteKind, settings, startDate, totalStayPrice,
      touristTaxAddedGuestsAmount, touristTaxInComplement, touristTaxTotal, validUntil, refundedStayCredit,
      complementCreditPhantom,
    } = ctx;
    const { bookingDate, existingDepositDueDate, existingBalanceDueDate, existingStartDate, today } = ctx.clock;

    // The two readings of money received go through the PaymentLedger port here, under the conditions the plan has always
    // read them: a collected bucket has a split to carve out, read from the stay's receipts (rule 48: the one read of what was
    // received); a direct stay whose solde is not collected may have an installment plan (rules 35 and 60 of
    // specs/payments/direct-installments.md: a bucket already collected is never zeroed, the acompte stays beside the plan). The unit gets values.
    const splitReceived = (depositPaid || balancePaid || complementPaid) ? paymentLedger.receipts(bookingId).splitReceived : null;
    const installmentPlanRead = isDirectChannel(platform) && !balancePaid ? paymentLedger.installments(bookingId) : null;

    // The two due dates are resolved AFTER the amounts (further down), because whether an échéance
    // exists at all depends on them — see the `resolveDepositDueDate` / `resolveBalanceDueDate` call
    // in `planSchedule` (specs/payments/payment-schedule-and-cancellation.md §3.1-§3.2).

    const {
      accommodationPreArrival, autoComplementAmount, autoDepositAmount, balanceDueDate, complementCollectedExcess,
      depositDueDate, endOfStayComplementAutoTotal, endOfStayComplementTotal, installmentPlan, installmentRest,
      isTouristTaxForcedToComplement, midStayLinesWithExcess, midStayRemainingDue, midStaySettledAll, noteCreditCuts, overCollectedTtc,
      planScheduled, platformIsNonDirect, preArrivalAmount, rawComplement, resolvedBalanceAmount,
      resolvedComplementAmount, resolvedDepositAmount, taxInComplement,
    } = planSchedule({
      totals: {
        finalPrice, totalStayPrice, touristTaxTotal, touristTaxAddedGuestsAmount, touristTaxInComplement,
        isTouristTaxCollectedOnArrival, forcedItemsTotal, complementForcedItemsTotal, platformGrossPin,
      },
      policy: {
        settings: settings.schedule, channel, platform, platformTakesDeposit, platformPayoutDueDays, quoteKind, devisPromise, validUntil,
        bookingDate, startDate, endDate, bookingId, depositDisabled, existingBalanceDueDate, existingStartDate, today,
      },
      planLines: {
        midStayExtras, midStayTotal, midStayUnforced, midStaySettledTotal, midStayRemainingTotal, midStaySettledNotes,
        endOfStaySasAmount, endOfStaySasAmountAuto,
      },
      overrides: { depositAmountOverride, complementAmountOverride },
      receipts: {
        depositPaid, balancePaid, complementPaid, depositAmount, balanceAmount, complementAmount, existingDepositDueDate,
        paidSoldeCaptured, paidSoldeTaxTtc, endOfStayComplementSettled, refundedStayCredit, complementCreditPhantom,
      },
      ledger: { splitReceived, installmentPlan: installmentPlanRead },
    });

    return {
      ...ctx,
      accommodationPreArrival, autoComplementAmount, autoDepositAmount, balanceDueDate,
      complementCollectedExcess, depositDueDate, endOfStayComplementAutoTotal, endOfStayComplementTotal,
      installmentPlan, installmentRest, isTouristTaxForcedToComplement, midStayLinesWithExcess, midStayRemainingDue,
      midStaySettledAll, noteCreditCuts, overCollectedTtc, planScheduled, platformIsNonDirect, preArrivalAmount,
      rawComplement, resolvedBalanceAmount, resolvedComplementAmount, resolvedDepositAmount,
      taxInComplement,
    };
  },
};

module.exports = step;
