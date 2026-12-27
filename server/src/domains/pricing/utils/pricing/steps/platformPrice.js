/**
 * STEP platformPrice — PLATFORM PRICE (specs/pricing/pricing-components.md §3 rule 52).
 *
 * Back-solves the accommodation from the platform brut and picks the accommodation actually charged.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney } = require('../../../../../shared/money');
const { resolvePlatformPrice } = require('../platformPrice');
const { directAccommodationPrice } = require('../discounts');

const step = {
  id: 'platformPrice',
  requires: [
    'accommodationBaseTotal', 'composedStay', 'customFinalPrice', 'extraGuestInBrutSurcharge', 'nightsFixedAmount', 'normalizedDiscountPercent',
    'platformGrossPin', 'preArrivalOptionsResources', 'touristTaxGap', 'accommodationDiscountShareCents',
  ],
  provides: ['accommodationAdjustedPrice', 'pinnedAccommodation'],
  apply(ctx) {
    const {
      accommodationBaseTotal, composedStay, customFinalPrice, extraGuestInBrutSurcharge, nightsFixedAmount, normalizedDiscountPercent,
      platformGrossPin, preArrivalOptionsResources, touristTaxGap, accommodationDiscountShareCents,
    } = ctx;

    // specs/platforms/platform-host-statement-and-commission-vat.md rules 1, 3, 7 — the brut is the host amount of the statement:
    // the rent is what remains of it once the platform-billed extras and the extra-guest surcharge are out, plus the
    // tourist-tax gap of a reversed tax. Nothing else is subtracted.
    const { accommodation: pinnedAccommodation } = resolvePlatformPrice({
      gross: platformGrossPin,
      extraGuestsInBrut: extraGuestInBrutSurcharge,
      platformLines: preArrivalOptionsResources,
      taxGap: touristTaxGap,
    });
    const accommodationAdjustedPrice = roundMoney(
      pinnedAccommodation != null
        ? pinnedAccommodation
        : directAccommodationPrice({ accommodationBaseTotal, normalizedDiscountPercent, nightsFixedAmount, customFinalPrice, accommodationDiscountShareCents, composedStay })
    );

    // Grouped-platform-listings rule 15 — a composed stay's properties share the pinned rent: the composition (lines, stored parts, nights) follows it.
    const composedTax = composedStay && pinnedAccommodation != null && typeof composedStay.withPinnedRent === 'function'
      ? composedStay.withPinnedRent(pinnedAccommodation, ctx.composedTax, ctx.resolvedPlatformPaidGuests) : ctx.composedTax;
    return { ...ctx, accommodationAdjustedPrice, pinnedAccommodation, composedTax };
  },
};

module.exports = step;
