/**
 * Qonto payment-link VAT items builder (specs/payments/payment-links-vat.md).
 *
 * Qonto's `POST /v2/payment_links` takes a basket of items, each with its own `unit_price` (**HT**),
 * `vat_rate` (string %) and quantity 1. Qonto computes each line total as
 *   round_half_up(unit_price × (1 + vat_rate/100), 2)
 * and the link `amount` = the SUM of the per-line totals (verified live in sandbox 2026-07-03).
 *
 * GuestFlow prices are TTC and the CHARGED total is inviolable. So we send HT per taxable line and
 * guarantee the exact total: floor the HT (residual after Qonto's rounding is then always ≥ 0) and fold
 * the ≤1-cent-per-line residual into a small 0 %-VAT "Ajustement" line — never into the tourist-tax
 * line, whose amount the guest checks against the stay. All arithmetic is in INTEGER cents — floating point breaks half-up rounding
 * (e.g. 23295 × 1.1 = 25624.499999996 in FP → would round to 256.24 instead of 256.25).
 */
const { rateToBasis, lineTotalCents, htFromTtc } = require('../../pricing/utils/pricing/vat');

/**
 * Build the wire items for a payment link.
 *   components: [{ title, grossCents, taxable, vatRatePercent? }]  — grossCents are TTC cents; the SUM is the exact charge.
 *   vatRatePercent: the VAT rate applied to taxable components that carry none of their own (non-taxable → 0 %).
 * Returns { items: [{ title, amountCents(HT, cents), vatRate(percent) }], expectedTotalCents }.
 * `expectedTotalCents` MUST equal the caller's charged amount and is asserted against Qonto's response.
 */
function buildVatItems({ components, vatRatePercent }) {
  const list = (Array.isArray(components) ? components : []).filter((c) => c && Math.round(Number(c.grossCents || 0)) > 0);
  const target = list.reduce((s, c) => s + Math.round(Number(c.grossCents)), 0);

  const items = list.map((c) => {
    const grossCents = Math.round(Number(c.grossCents));
    // A component may carry an optional free-text `description` (specs/payments/qonto-payment-link-reference.md):
    // pure passenger data forwarded to the Qonto item, it never affects amounts.
    const description = c.description != null && String(c.description).trim() ? String(c.description) : undefined;
    // A component may carry its own rate (a line of the sale detail, pricing-components rule 91); otherwise the basket's.
    const ratePercent = c.vatRatePercent != null ? Number(c.vatRatePercent) : vatRatePercent;
    const R = rateToBasis(ratePercent);
    if (!c.taxable || R <= 0) {
      return { title: String(c.title || 'Ligne'), amountCents: grossCents, vatRate: 0, description, _lineTotal: grossCents, _taxable: false };
    }
    const htCents = htFromTtc(grossCents, R);
    return { title: String(c.title || 'Ligne'), amountCents: htCents, vatRate: ratePercent, description, _lineTotal: lineTotalCents(htCents, R), _taxable: true };
  });

  const predicted = items.reduce((s, it) => s + it._lineTotal, 0);
  let residual = target - predicted; // ≥ 0 by construction (floored HT)

  if (residual > 0) {
    // A line of its own (rule 3, amended 2026-10-18): the 0 %-VAT lines are the tourist tax, a figure
    // the guest can check against the stay (nights × rate), so they never absorb the rounding.
    items.push({ title: 'Ajustement', amountCents: residual, vatRate: 0, _lineTotal: residual, _taxable: false });
    residual = 0;
  }

  return {
    items: items.map(({ title, amountCents, vatRate, description }) => (
      description ? { title, amountCents, vatRate, description } : { title, amountCents, vatRate }
    )),
    expectedTotalCents: target,
  };
}

module.exports = { buildVatItems, lineTotalCents, htFromTtc, rateToBasis };
