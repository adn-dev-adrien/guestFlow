/**
 * STEP vat — VAT (specs/pricing/pricing-components.md §3 rule 52).
 *
 * Splits the accommodation, options and resources TTC amounts into net and VAT through the VAT component.
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const { roundMoney, toCents, fromCents } = require('../../../../../shared/money');
const { vatOf } = require('../vat');
const { partsOf, taggedParts, withInsuranceRates, isInsuranceClass, isMarginClass } = require('../../insuranceSplit');

const step = {
  id: 'vat',
  requires: ['accommodationAdjustedPrice', 'extraGuestSurcharge', 'finalOptionLines', 'optionsTotal', 'resourcesTotal', 'settings', 'stayDiscountShares', 'vatRegime'],
  provides: [
    'accommodationNetPrice', 'accommodationVatAmount', 'familyVat', 'insuranceVat', 'optionsNetPrice', 'optionsVatAmount',
    'resourcesNetPrice', 'resourcesVatAmount', 'totalNetPrice', 'totalVatAmount', 'vatPercentageAccommodation',
    'vatPercentageOptions', 'vatPercentageResources',
  ],
  apply(ctx) {
    const {
      accommodationAdjustedPrice, extraGuestSurcharge, finalOptionLines, optionsTotal, resourcesTotal, settings, stayDiscountShares, vatRegime,
    } = ctx;

    // Cancellation-insurance rule 36 — a processor-priced line is two parts: the insurer's premium (exempt) and our margin at its own rate.
    // Both leave the options group and are cut apart; the guest's line and total do not move.
    const insuranceTagged = (finalOptionLines || []).flatMap((line) => {
      const parts = partsOf(line, toCents(line.totalPrice));
      return parts ? taggedParts(parts, { customerContext: 'hosted', source: { kind: 'line' } }) : [];
    });
    const insuranceCents = insuranceTagged.reduce((sum, tagged) => sum + tagged.amountCents, 0);

    // VAT calculations (all prices are TTC - VAT already included). Two global rates: accommodation
    // has its own; options, custom options and resources all use the standard rate.
    // For TTC prices: VAT amount = TTC × (vatRate / (100 + vatRate))
    // specs/accounting/single-vat-rate.md rule 13 — the extra-guest supplement is a supplement on the nights: it is
    // part of the accommodation's VAT base, as in the stored summary and the accounting export.
    // Devis-discount-line rule 7: the stay discount's share of each family comes off before the VAT is cut, so each family's net and VAT are those of what is paid.
    const accommodationVatBase = roundMoney(accommodationAdjustedPrice + extraGuestSurcharge - stayDiscountShares.accommodationCents / 100);
    const familyVat = vatOf([
      { amountCents: toCents(accommodationVatBase), vatClass: 'accommodation', customerContext: 'hosted', source: { kind: 'accommodation' } },
      { amountCents: toCents(optionsTotal) - stayDiscountShares.optionsCents - insuranceCents, vatClass: 'options', customerContext: 'hosted', source: { kind: 'line' } },
      { amountCents: toCents(resourcesTotal) - stayDiscountShares.resourcesCents, vatClass: 'resources', customerContext: 'hosted', source: { kind: 'line' } },
      ...insuranceTagged,
    ], { regime: vatRegime, settings: withInsuranceRates(settings.vat) });
    const [accommodationVat, optionsVat, resourcesVat] = ['accommodation', 'options', 'resources']
      .map((vatClass) => familyVat.groups.find((group) => group.vatClass === vatClass));
    // The rate each group was taxed at (specs/accounting/single-vat-rate.md): the quote prints what the VAT component applied.
    const vatPercentageAccommodation = accommodationVat.rate;
    const vatPercentageOptions = optionsVat.rate;
    const vatPercentageResources = resourcesVat.rate;
    const accommodationVatAmount = fromCents(accommodationVat.vatCents);
    const accommodationNetPrice = fromCents(accommodationVat.netCents);

    // The options family is the options group and the two parts of an insurance line; the parts are also given apart, for the recap by rate.
    const insuranceGroups = familyVat.groups.filter((group) => isInsuranceClass(group.vatClass));
    const optionsVatAmount = fromCents(optionsVat.vatCents + insuranceGroups.reduce((sum, group) => sum + group.vatCents, 0));
    const optionsNetPrice = fromCents(optionsVat.netCents + insuranceGroups.reduce((sum, group) => sum + group.netCents, 0));
    const insuranceVat = insuranceGroups.length
      ? {
        premium: { baseCents: insuranceGroups.filter((group) => !isMarginClass(group.vatClass)).reduce((sum, group) => sum + group.netCents, 0), rate: 0 },
        margin: insuranceGroups.filter((group) => isMarginClass(group.vatClass)).map((group) => ({ rate: group.rate, baseCents: group.netCents, vatCents: group.vatCents })),
      }
      : null;

    const resourcesVatAmount = fromCents(resourcesVat.vatCents);
    const resourcesNetPrice = fromCents(resourcesVat.netCents);

    const totalVatAmount = fromCents(familyVat.totals.vatCents);
    const totalNetPrice = fromCents(familyVat.totals.netCents);

    return {
      ...ctx,
      accommodationNetPrice, accommodationVatAmount, familyVat, insuranceVat, optionsNetPrice, optionsVatAmount,
      resourcesNetPrice, resourcesVatAmount, totalNetPrice, totalVatAmount, vatPercentageAccommodation,
      vatPercentageOptions, vatPercentageResources,
    };
  },
};

module.exports = step;
