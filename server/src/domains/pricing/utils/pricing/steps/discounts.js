/**
 * STEP discounts — DISCOUNTS (specs/pricing/pricing-components.md §3 rule 52).
 *
 * The accommodation discount, delta and override figures and the engine price without any manual lever.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney, sumMoney } = require('../../../../../shared/money');
const { nightsAfterDiscount } = require('../discounts');

const step = {
  id: 'discounts',
  requires: [
    'accommodationAdjustedPrice', 'accommodationBaseTotal', 'baseAccommodationPrice', 'composedStay', 'customFinalPrice',
    'extraGuestSurcharge', 'nightsFixedAmount', 'normalizedDiscountPercent', 'optionsTotal', 'pinnedAccommodation', 'resourcesTotal',
    'accommodationDiscountShareCents',
  ],
  provides: [
    'accommodationDeltaAmount', 'accommodationDeltaType', 'accommodationDiscountAmount',
    'baseAccommodationAdjustedPrice', 'engineFinalPrice', 'priceOverridden',
  ],
  apply(ctx) {
    const {
      accommodationAdjustedPrice, accommodationBaseTotal, baseAccommodationPrice, composedStay, customFinalPrice,
      extraGuestSurcharge, nightsFixedAmount, normalizedDiscountPercent, optionsTotal, pinnedAccommodation, resourcesTotal,
      accommodationDiscountShareCents,
    } = ctx;

    const accommodationDiscountAmount = roundMoney(Math.max(0, accommodationBaseTotal - accommodationAdjustedPrice));
    const accommodationDeltaAmount = roundMoney(Math.abs(accommodationBaseTotal - accommodationAdjustedPrice));
    const baseAccommodationAdjustedPrice = roundMoney(
      pinnedAccommodation != null
        ? pinnedAccommodation
        : nightsAfterDiscount({
          discount: { percent: normalizedDiscountPercent, amount: nightsFixedAmount, customPrice: customFinalPrice },
          accommodation: baseAccommodationPrice,
          composedStay,
        }) - accommodationDiscountShareCents / 100
    );
    const accommodationDeltaType = accommodationAdjustedPrice < accommodationBaseTotal
      ? 'reduction'
      : accommodationAdjustedPrice > accommodationBaseTotal
        ? 'increase'
        : 'none';

    // Engine price = what the pricing engine computes ignoring any manual override, so the client can
    // show the engine value alongside an overridden price. `finalPrice` stays the effective amount.
    const priceOverridden = pinnedAccommodation != null || Number.isFinite(customFinalPrice);
    const engineAccommodationPrice = nightsAfterDiscount({
      discount: { percent: normalizedDiscountPercent, amount: nightsFixedAmount },
      accommodation: accommodationBaseTotal,
      composedStay,
    }) - accommodationDiscountShareCents / 100;
    const engineFinalPrice = sumMoney([engineAccommodationPrice, extraGuestSurcharge, optionsTotal, resourcesTotal]);

    return {
      ...ctx,
      accommodationDeltaAmount, accommodationDeltaType, accommodationDiscountAmount,
      baseAccommodationAdjustedPrice, engineFinalPrice, priceOverridden,
    };
  },
};

module.exports = step;
