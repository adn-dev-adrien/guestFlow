/**
 * A promo code's discount on a composed session of the site (specs/site/promo-codes.md rule 14, SDK 2.78.0). Pure: it takes the composition of `publicSessionService.compose` (the lines the visitor
 * pays, equipment and add-ons included) and a discount already judged, and answers the same composition at what is due — the pay items cut in proportion (largest remainder), the VAT of the
 * recap cut on the net, the recap saying the code's line. The sale itself is written by the core (`standaloneSale.sell({ discount })`) from the same amount.
 */

/** `total` cents shared over `weights` in proportion, the cents left going to the largest remainders. */
function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(total > 0) || !(sum > 0)) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const shares = exact.map(Math.floor);
  let left = total - shares.reduce((a, b) => a + b, 0);
  exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index)
    .forEach(({ index }) => { if (left > 0) { shares[index] += 1; left -= 1; } });
  return shares;
}

/** The VAT inside a gross amount at `ratePercent`, cut once per rate of the document (as the engine does). */
const vatOfGross = (grossCents, ratePercent) => grossCents - Math.round((grossCents * 10000) / (10000 + Math.round(Number(ratePercent) * 100)));

/**
 * → the composition at what is due: `dueCents` (net), `payItems` (net, a line left at 0 € dropped), `discount: { code, label, cents }`, and a `view` that carries `subtotalCents`, `promo`
 * and the net `dueCents` / `vat`. A discount above what the session costs is capped at it.
 */
function withDiscount(composed, { code, label, displayLabel, cents }) {
  const cap = Math.min(Math.max(0, Math.round(Number(cents) || 0)), composed.totalCents);
  const shares = allocate(cap, composed.payItems.map((item) => item.totalCents));
  const payItems = composed.payItems.map((item, index) => ({ ...item, totalCents: item.totalCents - shares[index] })).filter((item) => item.totalCents > 0);
  const gross = new Map();
  payItems.forEach((item) => gross.set(item.vatRatePercent, (gross.get(item.vatRatePercent) || 0) + item.totalCents));
  const vat = [...gross.entries()].sort((a, b) => a[0] - b[0]).map(([rate, total]) => ({ rate, cents: vatOfGross(total, rate) }));
  const dueCents = composed.totalCents - cap;
  return {
    ...composed,
    payItems,
    dueCents,
    discount: { code, label, cents: cap },
    view: {
      ...composed.view,
      subtotalCents: composed.totalCents,
      dueCents,
      vat,
      promo: { code, label: displayLabel || label, discountCents: cap },
    },
  };
}

module.exports = { withDiscount, allocate };
