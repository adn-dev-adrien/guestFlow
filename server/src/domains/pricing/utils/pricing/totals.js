/**
 * TOTALS — what the steps before it returned, added up (specs/pricing/pricing-components.md §3 rules 15, 51).
 *
 * Contract: `aggregateTotals({ accommodation, extraGuestSurcharge, optionsTotal, resourcesTotal, touristTaxTotal, subtotal,
 * vat, stayDiscountCents? })` → `{ finalPrice, discountAmount, totalStayPrice, vatByRate, breakdown }`. `finalPrice` is the sum of the four
 * priced parts, `totalStayPrice` that plus the tourist tax, `discountAmount` is what DISCOUNTS says the stay lost between
 * `subtotal` and the priced parts (the stay discount line, `stayDiscountCents`, comes off `finalPrice` after them and is not in it), `vatByRate` is the VAT component's per-rate rows as they came, `breakdown` lists the parts
 * in the order the fiche prints them.
 *
 * It holds no formula of its own: a sum of provided amounts, the discount unit's `discountAmountOf` and the VAT unit's
 * rows. Pure: no DB, no clock, no settings.
 */
const { sumMoney, takeOffCents } = require('../../../../shared/money');
const { discountAmountOf } = require('./discounts');

function aggregateTotals({
  accommodation, extraGuestSurcharge, optionsTotal, resourcesTotal, touristTaxTotal, subtotal, vat, stayDiscountCents = 0,
}) {
  const grossPrice = sumMoney([accommodation, extraGuestSurcharge, optionsTotal, resourcesTotal]);
  // Devis-discount-line rule 6: the stay discount line is taken off here, after the parts; `discountAmount` stays what the other discounts took off.
  const finalPrice = stayDiscountCents > 0 ? takeOffCents(grossPrice, stayDiscountCents) : grossPrice;
  const totalStayPrice = sumMoney([finalPrice, touristTaxTotal]);
  return {
    finalPrice,
    discountAmount: discountAmountOf({ subtotal, finalPrice: grossPrice }),
    totalStayPrice,
    vatByRate: vat ? vat.byRate : [],
    breakdown: [
      { key: 'accommodation', amount: accommodation },
      { key: 'extraGuests', amount: extraGuestSurcharge },
      { key: 'options', amount: optionsTotal },
      { key: 'resources', amount: resourcesTotal },
      { key: 'touristTax', amount: touristTaxTotal },
    ],
  };
}

module.exports = { aggregateTotals };
