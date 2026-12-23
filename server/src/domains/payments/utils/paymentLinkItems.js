/**
 * Qonto payment-link VAT items builder (specs/payments/payment-links-vat.md rules 3, 6, 9).
 *
 * Qonto's `POST /v2/payment_links` takes a basket of items, each with its own `unit_price` (**HT**),
 * `vat_rate` (string %) and quantity 1. Qonto adds the UNROUNDED TTC of every item and rounds the sum once, half-up:
 *   amount = round_half_up(Σ unit_price_i × (1 + vat_rate_i/100), 2)
 * (fits all six measurements of the spec, §9 Q1).
 *
 * GuestFlow prices are TTC and the CHARGED total is inviolable. So each taxable component starts at the HT nearest to
 * its TTC, and when the predicted amount misses the charge the HTs are shifted by the fewest cents (each by at most
 * 2) until it hits it exactly. The 0 % items (the tourist tax, a figure the guest checks against the stay) are never
 * moved, and no « Ajustement » item exists. When no shift reaches the charge, every taxable item goes at its TTC at
 * 0 % (rule 6). All arithmetic is in INTEGER cents — floating point breaks half-up rounding
 * (e.g. 23295 × 1.1 = 25624.499999996 in FP → would round to 256.24 instead of 256.25).
 */
const { rateToBasis, lineTotalCents } = require('../../pricing/utils/pricing/vat');

const MAX_ITEM_SHIFT = 2;
// shortcut: a basket needing more than 6 shifted cents in total is sent at 0 %; one more cent never helped in the sweeps.
const MAX_TOTAL_SHIFT = 6;

// Qonto's amount for [{ ht, R }] (HT cents, rate basis): the unrounded TTC of every item summed, rounded half-up once.
function predictedCents(parts) {
  const scaled = parts.reduce((sum, p) => sum + p.ht * (10000 + p.R), 0);
  return Math.floor((scaled + 5000) / 10000);
}

// The HT cents nearest to ttc / (1 + R/10000), half-up.
function nearestHtCents(ttcCents, R) {
  return Math.floor((ttcCents * 20000 + (10000 + R)) / (2 * (10000 + R)));
}

// Spreads `shift` cents over a rate's items (largest TTC first, at most MAX_ITEM_SHIFT each, HT ≥ 1); null when it cannot.
function spread(group, shift) {
  const sign = Math.sign(shift);
  let left = Math.abs(shift);
  const hts = group.map((t) => {
    const room = sign < 0 ? Math.min(MAX_ITEM_SHIFT, t.ht - 1) : MAX_ITEM_SHIFT;
    const d = Math.min(room, left);
    left -= d;
    return t.ht + sign * d;
  });
  return left === 0 ? hts : null;
}

// The smallest total shift that makes the prediction equal `target`; null when none. Qonto's amount only depends on
// the HT sum of each rate, so the search runs over one shift per rate (a handful) and each rate's shift is then spread
// over its items — never over every combination of items, which grows as C(items, 6).
function shiftedHts(taxable, fixedCents, target) {
  const groups = [];
  taxable.forEach((t) => {
    const g = groups.find((x) => x.R === t.R);
    if (g) g.items.push(t); else groups.push({ R: t.R, items: [t] });
  });
  const shifts = new Array(groups.length).fill(0);
  const hits = () => predictedCents(groups.map((g, i) => ({ ht: g.items.reduce((s, t) => s + t.ht, 0) + shifts[i], R: g.R }))
    .concat([{ ht: fixedCents, R: 0 }])) === target;
  const place = (i, left) => {
    if (i === groups.length) return left === 0 && hits();
    const cap = MAX_ITEM_SHIFT * groups[i].items.length;
    for (let mag = Math.min(cap, left); mag >= 0; mag -= 1) {
      for (const sign of mag === 0 ? [0] : [1, -1]) {
        shifts[i] = mag * sign;
        if (spread(groups[i].items, shifts[i]) && place(i + 1, left - mag)) return true;
      }
    }
    shifts[i] = 0;
    return false;
  };
  for (let total = 0; total <= MAX_TOTAL_SHIFT; total += 1) {
    if (place(0, total)) {
      const byItem = new Map();
      groups.forEach((g, i) => spread(g.items, shifts[i]).forEach((ht, j) => byItem.set(g.items[j], ht)));
      return taxable.map((t) => byItem.get(t));
    }
  }
  return null;
}

/**
 * Build the wire items for a payment link.
 *   components: [{ title, grossCents, taxable, vatRatePercent? }]  — grossCents are TTC cents; the SUM is the exact charge.
 *   vatRatePercent: the VAT rate applied to taxable components that carry none of their own (non-taxable → 0 %).
 * Returns { items: [{ title, amountCents(HT, cents), vatRate(percent), grossCents(TTC, never sent), description? }], expectedTotalCents }.
 * `grossCents` lets the Qonto client remake the link at 0 % should Qonto still answer another amount.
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
    const title = String(c.title || 'Ligne');
    if (!c.taxable || R <= 0) return { title, amountCents: grossCents, vatRate: 0, grossCents, description, R: 0 };
    return { title, amountCents: nearestHtCents(grossCents, R), vatRate: ratePercent, grossCents, description, R };
  });

  const taxable = items.filter((it) => it.R > 0).sort((a, b) => b.grossCents - a.grossCents)
    .map((it) => ({ it, ht: it.amountCents, R: it.R }));
  const fixedCents = items.filter((it) => it.R === 0).reduce((s, it) => s + it.amountCents, 0);

  if (taxable.length) {
    const hts = shiftedHts(taxable, fixedCents, target);
    taxable.forEach((t, i) => {
      if (hts) t.it.amountCents = hts[i];
      else { t.it.amountCents = t.it.grossCents; t.it.vatRate = 0; }
    });
  }

  return {
    items: items.map(({ title, amountCents, vatRate, grossCents, description }) => (
      description ? { title, amountCents, vatRate, grossCents, description } : { title, amountCents, vatRate, grossCents }
    )),
    expectedTotalCents: target,
  };
}

module.exports = { buildVatItems, lineTotalCents, rateToBasis, predictedCents };
