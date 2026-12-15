/**
 * STEP settlement — SETTLEMENT (specs/pricing/pricing-components.md §3 rule 52).
 *
 * The complement's detail lines and its split by moment.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { planSettlement } = require('../settlement');
const { extraLineKey } = require('../storedLines');
const { gapBasis, extraGuestFactsOf } = require('../../../../catalogue/utils/complementGapLines');
const { extrasShareCentsOf } = require('../../stayDiscountStored');
const { toCents, roundMoney } = require('../../../../../shared/money');

const anyCaptured = (values) => values.some((value) => value != null);

// specs/sas/arrival-complement-gap-lines.md rule 1 — what the stay's lines cover of the arrival complement's gap, read from the live lines and
// from what the acompte and the solde captured (`gapContribs`): null while nothing was captured, the complement then has no gap to name.
function gapBasisOf(ctx) {
  const { gapContribs, finalOptionLines, resourceLines, midStayExtras, finalPrice, stayDiscount, nights, persons, lockedTariff, settings } = ctx;
  if (!gapContribs) return null;
  const lines = [
    ...finalOptionLines.map((line) => ({ ...line, bucket: 'options', label: String(line.title || line.name || '') })),
    ...resourceLines.map((line) => ({ ...line, bucket: 'resources', label: String(line.title || line.name || '') })),
  ];
  const hasContribs = anyCaptured([...Object.values(gapContribs), ...lines.flatMap((line) => [line.acompteContribTtc, line.soldeContribTtc])]);
  if (!hasContribs) return null;
  const linesTotal = lines.reduce((sum, line) => sum + Number(line.totalPrice || 0), 0);
  const tariff = lockedTariff || {
    includedGuests: ctx.includedGuests, extraGuestPrice: ctx.extraGuestUnitPrice, extraGuestPriceUnit: ctx.extraGuestPriceUnit, extraGuestTiers: ctx.extraGuestCalc.tiers,
  };
  return gapBasis({
    lines,
    midStayByKey: midStayExtras.byKey,
    keyOf: extraLineKey,
    accommodation: {
      currentTtc: Math.max(0, roundMoney(Number(finalPrice || 0) - linesTotal + extrasShareCentsOf({ stayDiscount }) / 100)),
      acompteContribTtc: gapContribs.accommodationAcompteContribTtc,
      soldeContribTtc: gapContribs.accommodationSoldeContribTtc,
    },
    tax: {
      currentCents: toCents(Number(ctx.touristTaxTotal || 0) - Number(ctx.taxInComplement || 0)),
      contribCents: toCents(Number(gapContribs.touristTaxAcompteContribTtc || 0) + Number(gapContribs.touristTaxSoldeContribTtc || 0)),
      rateCents: toCents(settings && settings.touristTax ? settings.touristTax.perPersonNight : 0),
    },
    extraGuest: extraGuestFactsOf({ tariff, persons }),
    nights,
    hasContribs,
  });
}

// specs/sas/arrival-complement-gap-lines.md rules 11-12 — what names the tax inside a closed plan's rest: the tax the plan carries, what it asks for the
// stay, what it collected, and the tax its installments book (read from the ledger's summary, only when there is a rest).
function planRestFactsOf(ctx) {
  const { installmentPlan, installmentRest, planScheduled, touristTaxTotal, taxInComplement, nights, settings } = ctx;
  if (!installmentPlan || !(installmentRest > 0)) return null;
  const planTaxCents = Math.max(0, toCents(touristTaxTotal) - toCents(taxInComplement));
  const stayCents = Math.max(0, toCents(planScheduled) + toCents(installmentRest) - planTaxCents);
  return {
    planTaxCents,
    stayCents,
    paidCents: toCents(installmentPlan.paid),
    bookedTaxCents: planTaxCents > 0 && typeof installmentPlan.bookedTaxCents === 'function' ? installmentPlan.bookedTaxCents(planTaxCents, stayCents) : null,
    rateCents: toCents(settings && settings.touristTax ? settings.touristTax.perPersonNight : 0),
    nights,
  };
}

const step = {
  id: 'settlement',
  requires: [
    'complementCollected', 'complementDeferredToCheckout', 'complementPaid', 'endOfStayComplementTotal',
    'extraGuestComplementCount', 'extraGuestComplementSurcharge', 'finalOptionLines', 'installmentRest',
    'isTouristTaxCollectedOnArrival', 'isTouristTaxForcedToComplement', 'midStayExtras', 'midStaySettledAll',
    'resolvedComplementAmount', 'resourceLines', 'taxInComplement',
    'gapContribs', 'finalPrice', 'stayDiscount', 'nights', 'persons', 'lockedTariff', 'settings', 'touristTaxTotal', 'includedGuests',
    'extraGuestUnitPrice', 'extraGuestPriceUnit', 'extraGuestCalc', 'installmentPlan', 'planScheduled',
  ],
  provides: ['complementDetailLines', 'complementSplit'],
  apply(ctx) {
    const {
      complementCollected, complementDeferredToCheckout, complementPaid, endOfStayComplementTotal,
      extraGuestComplementCount, extraGuestComplementSurcharge, finalOptionLines, installmentRest,
      isTouristTaxCollectedOnArrival, isTouristTaxForcedToComplement, midStayExtras, midStaySettledAll,
      resolvedComplementAmount, resourceLines, taxInComplement,
    } = ctx;

    const { complementDetailLines, complementSplit } = planSettlement({
      lines: {
        finalOptionLines, resourceLines, midStayExtras, extraGuestComplementSurcharge, extraGuestComplementCount,
      },
      stayLevel: {
        resolvedComplementAmount, taxInComplement, isTouristTaxCollectedOnArrival, isTouristTaxForcedToComplement,
        midStaySettledAll, endOfStayComplementTotal, installmentRest, gapBasis: gapBasisOf(ctx), planRestFacts: planRestFactsOf(ctx),
      },
      receipts: { complementPaid, complementCollected, complementDeferredToCheckout },
    });

    return { ...ctx, complementDetailLines, complementSplit };
  },
};

module.exports = step;
