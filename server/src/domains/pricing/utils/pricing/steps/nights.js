/**
 * STEP nights — NIGHTS (specs/pricing/pricing-components.md §3 rule 52).
 *
 * Prices the nights of the stay (locked nights replayed), refuses a stay with none, and checks the changeover
 * days.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney } = require('../../../../../shared/money');
const { mergeNightlyBreakdownWithLocked, calculateBaseStayPrice } = require('../nights');
const { checkChangeover } = require('../../changeover');

const step = {
  id: 'nights',
  requires: ['composedStay', 'endDate', 'lockedNightlyBreakdown', 'rules', 'startDate'],
  provides: [
    'baseAccommodationPrice', 'changeover', 'freshUnpricedNights', 'maxNightsBreached', 'maxNightsRules',
    'mergedNightly', 'minNightsBreached', 'minNightsRules', 'nightlyBreakdown', 'nights', 'requiredMaxNights',
    'requiredMinNights', 'totalPrice',
  ],
  apply(ctx) {
    const { composedStay, endDate, lockedNightlyBreakdown, rules, startDate } = ctx;

    // specs/reservations/domain-privatization.md rules 13, 15 — a composed stay brings its own nights (the sum of its properties and
    // extra beds); the minimum, maximum and changeover of one property are information on it, never a refusal.
    if (composedStay) {
      if (!composedStay.nightly.length) return { ...ctx, halt: true };
      const composedNightly = composedStay.nightly.map((night, index) => ({
        date: String(night.date),
        nightNumber: index + 1,
        pricingMode: night.pricingMode || 'fixed',
        seasonLabel: night.seasonLabel || 'Standard',
        price: roundMoney(night.price),
      }));
      const composedTotal = roundMoney(composedNightly.reduce((sum, night) => sum + night.price, 0));
      return {
        ...ctx,
        baseAccommodationPrice: composedTotal,
        changeover: { breached: false, arrivalBreached: false, departureBreached: false, requiredArrivalWeekday: null, requiredDepartureWeekday: null, requiredArrivalDayLabel: null, requiredDepartureDayLabel: null },
        freshUnpricedNights: [],
        maxNightsBreached: false,
        maxNightsRules: [],
        mergedNightly: { nightlyBreakdown: composedNightly, totalPrice: composedTotal, lockedDates: new Set() },
        // Multi-property-stays rule 12 — a multi stay is judged on the strictest minimum of its chosen properties; a privatization only informs (rule 15).
        minNightsBreached: Boolean(composedStay.minNights) && composedNightly.length < composedStay.minNights.required,
        minNightsRules: composedStay.minNights ? [{ ...composedStay.minNights, minNights: composedStay.minNights.required }] : [],
        nightlyBreakdown: composedNightly,
        nights: composedNightly.length,
        requiredMaxNights: null,
        requiredMinNights: composedStay.minNights ? composedStay.minNights.required : 1,
        totalPrice: composedTotal,
      };
    }

    const calculatedBase = calculateBaseStayPrice(rules, startDate, endDate);
    const {
      nights,
      nightlyBreakdown: freshNightlyBreakdown,
      requiredMinNights,
      minNightsRules,
      minNightsBreached,
      requiredMaxNights,
      maxNightsRules,
      maxNightsBreached,
      unpricedNights: freshUnpricedNights,
      degressiveSaving,
    } = calculatedBase;
    if (nights <= 0) {
      // The finished quote of a stay with no night is COMPOSE's (`haltedQuote`): the run stops here.
      return { ...ctx, halt: true };
    }

    const mergedNightly = mergeNightlyBreakdownWithLocked(lockedNightlyBreakdown, freshNightlyBreakdown);
    const nightlyBreakdown = mergedNightly.nightlyBreakdown;
    const baseAccommodationPrice = mergedNightly.totalPrice;

    const totalPrice = roundMoney(baseAccommodationPrice);

    // specs/pricing/tariff-recipes.md §3.4 rules 21-23 — changeover-day check, exposed beside the
    // min-nights fields and enforced by the controller with the same force-override pattern.
    const changeover = checkChangeover(rules, startDate, endDate);

    return {
      ...ctx,
      baseAccommodationPrice, changeover, degressiveSaving, freshUnpricedNights, maxNightsBreached, maxNightsRules,
      mergedNightly, minNightsBreached, minNightsRules, nightlyBreakdown, nights, requiredMaxNights,
      requiredMinNights, totalPrice,
    };
  },
};

module.exports = step;
