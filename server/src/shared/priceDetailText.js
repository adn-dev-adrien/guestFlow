/**
 * priceDetailText — the words under an option line whose units were not all charged the same price: « 3 × 12,00 € · 1 × 18,00 € »
 * (specs/options/option-day-evening-prices.md rule 10). The server groups the units (`priceDetail: [{ count, unitPrice }]`, euros); every document (the devis PDF, the invoice lines,
 * the guest app) prints these same words, each with its own money formatter. Pure — no DB, no clock.
 *
 *   priceDetailText(priceDetail, formatMoney = frenchEuros) → the text, or '' when there is no detail to say
 */
const { frenchEuros } = require('./money');

function priceDetailText(priceDetail, formatMoney = frenchEuros) {
  if (!Array.isArray(priceDetail)) return '';
  return priceDetail
    .filter((part) => part && Number(part.count) > 0)
    .map((part) => `${Number(part.count)} × ${formatMoney(Number(part.unitPrice || 0))}`)
    .join(' · ');
}

module.exports = { priceDetailText };
