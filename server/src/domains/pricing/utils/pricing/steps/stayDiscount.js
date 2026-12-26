/**
 * STEP stayDiscount — the stay discount line (specs/devis/devis-discount-line.md rules 1-9, 16).
 *
 * A line that has received money stays in the base (rule 2): the base never shrinks when a deposit is paid, so a stored percent keeps its
 * amount and a stored amount keeps being accepted. The shares (rule 7) are an allocation of revenue and VAT, never a re-pricing of a line.
 *
 * Judges the one discount typed on the stay (`stayDiscountRequest`: `{ mode, value, label }`) against its base — the accommodation
 * as priced (after « Prix ajusté » and the legacy percentage) plus the extra-guest surcharge plus the paid, not offered lines sold with
 * the stay, less the lines forced to the arrival complement (that moment collects them at their sold price) — and shares what it takes off over those items in cents (pricing-components rule 40). A refused request takes nothing off
 * and is answered as `stayDiscountError`. A platform sale never has one (rule 8).
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { fromCents } = require('../../../../../shared/money');
const { computeStayDiscount, stayDiscountDisplayLabel, stayDiscountLabelOf } = require('../discounts');

const NO_SHARES = Object.freeze({ totalCents: 0, accommodationCents: 0, optionsCents: 0, resourcesCents: 0, optionLineShareCents: [] });

const step = {
  id: 'stayDiscount',
  requires: [
    'accommodationAdjustedPrice', 'channel', 'extraGuestSurcharge', 'finalOptionLines', 'lineFacts', 'resourceLines',
    'stayDiscountRequest',
  ],
  provides: ['stayDiscount', 'stayDiscountError', 'stayDiscountShares'],
  apply(ctx) {
    const none = { ...ctx, stayDiscount: null, stayDiscountError: null, stayDiscountShares: NO_SHARES };
    const result = computeStayDiscount(ctx);
    if (result.none) return none;
    if (result.error) return { ...none, stayDiscountError: result.error };
    const { judged, baseCents, shares, optionLineShareCents } = result;
    const { stayDiscountRequest } = ctx;
    const label = stayDiscountLabelOf(stayDiscountRequest.label);
    const request = { mode: judged.request.mode, value: judged.request.value };
    return {
      ...ctx,
      stayDiscount: {
        ...request,
        label: label || null,
        displayLabel: stayDiscountDisplayLabel({ ...request, label }),
        amount: fromCents(judged.amountCents),
        base: fromCents(baseCents),
        shares: {
          accommodation: fromCents(shares.accommodationCents), options: fromCents(shares.optionsCents), resources: fromCents(shares.resourcesCents),
        },
      },
      stayDiscountError: null,
      stayDiscountShares: Object.freeze({ ...shares, optionLineShareCents }),
    };
  },
};

module.exports = step;
