/**
 * STEP discountLevers — DISCOUNTS (specs/pricing/pricing-components.md §3 rule 52).
 *
 * Normalises the price levers (discount percent, manual price) and the accommodation base a `percent_of_stay`
 * option is priced on.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney } = require('../money');
const { allocateDiscount, normalizeDiscountPercent, normalizeCustomPrice, validateStayDiscount } = require('../discounts');
const { toCents, fromCents } = require('../money');

const step = {
  id: 'discountLevers',
  requires: ['channel', 'customPrice', 'discountFixedAmount', 'discountPercent', 'discountTarget', 'extraGuestSurcharge', 'stayDiscountRequest', 'totalPrice'],
  provides: ['cancellationInsuranceBase', 'customFinalPrice', 'nightsFixedAmount', 'normalizedDiscountPercent', 'typedDiscountPercent'],
  apply(ctx) {
    const { channel, customPrice, discountFixedAmount, discountPercent, discountTarget, extraGuestSurcharge, stayDiscountRequest, totalPrice } = ctx;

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
      : allocateDiscount({ discount: { percent: normalizedDiscountPercent, amount: nightsFixedAmount, target: 'nights' }, accommodation: totalPrice }).accommodation)
      + extraGuestSurcharge;
    // devis-discount-line rule 2 (2026-12-09) — a stay discount in percent lowers the base by the accommodation's own share (the percentage, exactly).
    // An amount discount is shared over the lines too, and those are priced with this very base: it is not read here (see the spec's resolved answers).
    const typed = stayDiscountRequest && !(channel && channel.platformSale)
      ? validateStayDiscount({ mode: stayDiscountRequest.mode, value: stayDiscountRequest.value, baseCents: 0 }) : null;
    const percentShareCents = typed && typed.request && typed.request.mode === 'percent'
      ? Math.round((toCents(charged) * Number(typed.request.value)) / 100) : 0;
    const cancellationInsuranceBase = roundMoney(charged - fromCents(percentShareCents));

    return { ...ctx, cancellationInsuranceBase, customFinalPrice, nightsFixedAmount, normalizedDiscountPercent, typedDiscountPercent };
  },
};

module.exports = step;
