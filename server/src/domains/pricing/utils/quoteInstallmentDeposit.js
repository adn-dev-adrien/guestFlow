/**
 * The « Payer l'acompte » link of a devis (specs/payments/quote-full-or-installments.md rule 17): what it charges (installment 1 of the offer) and the
 * VAT basket it carries (specs/payments/payment-links-vat.md). Reads the devis; mints nothing.
 *
 *   installmentDepositOf(db, devisId)           { amountCents, shares, totalCents } | null   — null: the devis offers no installments now
 *   installmentDepositComponents(db, devisId)   { components, vatRatePercent } | null        — null: the single 0 %-VAT line stays
 */
const { taxShares } = require('../../payments/utils/installmentPlan');
const { toCents } = require('../../../shared/money');

function installmentDepositOf(db, devisId) {
  const live = require('../../devis/models/devisModel').findById(Number(devisId));
  const installments = live && live.paymentOffer && live.paymentOffer.installments;
  if (!Array.isArray(installments) || installments.length === 0) return null;
  const shares = installments.map((i) => Math.round(Number(i.amount) * 100));
  return { amountCents: shares[0], shares, totalCents: shares.reduce((sum, c) => sum + c, 0) };
}

function installmentDepositComponents(db, devisId, title = 'Acompte séjour (en 3 fois)') {
  const offer = installmentDepositOf(db, devisId);
  if (!offer) return null;
  const quote = require('../../devis/models/devisModel').recomputeQuote(Number(devisId));
  if (!quote) return null;
  const vatRatePercent = quote.vatPercentageAccommodation != null ? Number(quote.vatPercentageAccommodation) : 10;
  const taxOnArrival = Boolean(quote.touristTaxCollectedOnArrival) || Boolean(quote.touristTaxInComplement);
  const taxCents = taxOnArrival ? 0 : toCents(quote.touristTaxTotal);
  const share = taxShares(taxCents, offer.shares)[0] || 0;
  const taxable = offer.amountCents - share;
  if (taxable <= 0) return null;
  const components = [{ title, grossCents: taxable, taxable: true }];
  if (share > 0) components.push({ title: 'Taxe de séjour', grossCents: share, taxable: false });
  return { components, vatRatePercent };
}

module.exports = { installmentDepositOf, installmentDepositComponents };
