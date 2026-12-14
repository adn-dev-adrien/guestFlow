/**
 * STEP discountLevers — DISCOUNTS (specs/pricing/pricing-components.md §3 rule 52).
 *
 * Normalises the price levers (discount percent, manual price) and the accommodation base a `percent_of_stay`
 * option is priced on.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney } = require('../../../../../shared/money');
const { nightsAfterDiscount, normalizeDiscountPercent, normalizeCustomPrice } = require('../discounts');

const step = {
  id: 'discountLevers',
  requires: ['channel', 'composedStay', 'customPrice', 'discountFixedAmount', 'discountPercent', 'discountTarget', 'extraGuestSurcharge', 'totalPrice'],
  provides: ['cancellationInsuranceBase', 'customFinalPrice', 'nightsFixedAmount', 'normalizedDiscountPercent', 'typedDiscountPercent'],
  apply(ctx) {
    const { composedStay, customPrice, discountFixedAmount, discountPercent, discountTarget, extraGuestSurcharge, totalPrice } = ctx;

    // Price levers, normalised HERE rather than beside the totals below: a `percent_of_stay` option
    // (specs/payments/cancellation-insurance.md §3.1) is priced inside the option loop and needs them.
    // Rule 16: the percent of a stay discount aimed at the extras (or at everything) is shared out by `extras` over the lines and
    // the accommodation (rule 40); the nights' own formula then sees none, so nothing is discounted twice.
    const typedDiscountPercent = normalizeDiscountPercent(discountPercent);
    const normalizedDiscountPercent = discountTarget === 'nights' ? typedDiscountPercent : 0;
    const customFinalPrice = normalizeCustomPrice(customPrice);
    // Rule 16: a fixed amount aimed at the nights replaces the percent there; aimed elsewhere, EXTRAS shares it out.
    const nightsFixedAmount = discountTarget === 'nights' ? discountFixedAmount : null;
    // Assiette of a `percent_of_stay` option (rule 3): the ACCOMMODATION actually charged — the
    // nights after a discount or a manual override, plus the extra-guest surcharge (a supplement on
    // the nights, not an option). Options, resources, taxe de séjour and caution are excluded.
    //
    // Deliberately computed BEFORE the platform back-solve below (`platformGrossAmount` pins the
    // accommodation FROM the extras): reading the pinned accommodation here would be circular —
    // the option would depend on a total that depends on the option.
    const charged = (Number.isFinite(customFinalPrice)
      ? customFinalPrice
      : nightsAfterDiscount({ discount: { percent: normalizedDiscountPercent, amount: nightsFixedAmount }, accommodation: totalPrice, composedStay }))
      + extraGuestSurcharge;
    // devis-discount-line rule 2 (2026-12-09): the base is NOT lowered by a stay discount. The insurance line is itself a covered line of the
    // discount and takes its own share, so it already nets to the rate × the discounted accommodation; lowering the base too would discount it twice.
    const cancellationInsuranceBase = roundMoney(charged);

    return { ...ctx, cancellationInsuranceBase, customFinalPrice, nightsFixedAmount, normalizedDiscountPercent, typedDiscountPercent };
  },
};

module.exports = step;
