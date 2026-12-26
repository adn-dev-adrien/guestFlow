/**
 * STAY DISCOUNT STORED — what a save keeps of the stay discount's money (specs/devis/devis-discount-line.md rule 7): the amount taken off
 * (`stayDiscountAmount`, TTC, to the cent) and its shares per family (`stayDiscountShares`, JSON `{ accommodation, options, resources }` in euros,
 * summing exactly to the amount). A share allocates revenue and VAT; it never rewrites the sold price of a line.
 *
 * `stayDiscountColumnsOf(quote)` → the two columns a save writes (both `null` when the quote carries no discount).
 * `storedStayDiscount(row)` → `{ amountCents, accommodationCents, optionsCents, resourcesCents, extrasCents }` of a stored row, or null when it has none
 *   (`extrasCents` = options + resources: what the separate « Réduction sur le séjour » entry of the sale detail carries).
 * `extrasShareCentsOf(quote)` → the options' and resources' shares of the quote's discount, in cents.
 * `netStayDiscountLines(lines, shareCents)` / `netOfStayDiscount(quote)` — lines (or a quote's) net of a family's share, for the accounting split.
 *
 * Pure: no DB, no clock.
 */
const { toCents, fromCents, allocateCents } = require('../../../shared/money');

function stayDiscountColumnsOf(quote) {
  const discount = quote && quote.stayDiscount;
  if (!discount || !(Number(discount.amount) > 0) || !discount.shares) return { stayDiscountAmount: null, stayDiscountShares: null };
  const { accommodation, options, resources } = discount.shares;
  return {
    stayDiscountAmount: fromCents(toCents(discount.amount)),
    stayDiscountShares: JSON.stringify({ accommodation: Number(accommodation), options: Number(options), resources: Number(resources) }),
  };
}

// What the quote's discount takes off the options and the resources, in cents (0 without a discount).
function extrasShareCentsOf(quote) {
  const discount = quote && quote.stayDiscount;
  return discount && discount.shares ? toCents(discount.shares.options || 0) + toCents(discount.shares.resources || 0) : 0;
}

function storedStayDiscount(row) {
  if (!row || !(Number(row.stayDiscountAmount) > 0) || !row.stayDiscountShares) return null;
  let shares = null;
  try { shares = JSON.parse(row.stayDiscountShares); } catch { return null; }
  if (!shares) return null;
  const accommodationCents = toCents(shares.accommodation || 0);
  const optionsCents = toCents(shares.options || 0);
  const resourcesCents = toCents(shares.resources || 0);
  return {
    amountCents: toCents(row.stayDiscountAmount), accommodationCents, optionsCents, resourcesCents, extrasCents: optionsCents + resourcesCents,
  };
}

// The lines a family's share can come off: sold, not offered, collected before the arrival (a line the complement collects is billed at its sold price).
const sharesRevenue = (line) => !Number(line.offered || 0) && !Number(line.inComplement || 0) && Number(line.totalPrice) > 0;

/**
 * `netStayDiscountLines(lines, shareCents)` — the lines (`{ totalPrice, offered, inComplement }`, euros) with a family's share of the stay discount spread
 * over the ones it can lower, in proportion, to the cent. It is the revenue the family books, never a re-pricing of the sold line: callers use it
 * for the accounting split only. A share nothing can carry (every line offered or forced to the complement) leaves the lines as they are.
 */
function netStayDiscountLines(lines, shareCents) {
  if (!(shareCents > 0)) return lines;
  const eligible = lines.map((line, index) => ({ line, index })).filter(({ line }) => sharesRevenue(line));
  if (!eligible.length) return lines;
  const totals = eligible.map(({ line }) => Math.max(0, toCents(line.totalPrice)));
  const taken = allocateCents(Math.min(shareCents, totals.reduce((sum, cents) => sum + cents, 0)), totals);
  const out = lines.slice();
  eligible.forEach(({ line, index }, position) => { out[index] = { ...line, totalPrice: fromCents(totals[position] - taken[position]) }; });
  return out;
}

/**
 * `netCentsOfShare(lines, shareCents)` — the cents each line `{ totalCents, outside }` bills once the options' share of the stay discount is off: spread, in proportion and to the cent,
 * over the lines it was granted on (`outside` — a processor-priced insurance line, cancellation-insurance rule 36 — takes none). The ONE weighing the journal's receipt cut and the
 * invoices' insurance share both read, so they agree to the cent. A share nothing can carry leaves the lines as they are.
 */
function netCentsOfShare(lines, shareCents) {
  const totals = lines.map((line) => Math.max(0, Math.round(Number(line.totalCents) || 0)));
  const eligible = totals.map((cents, index) => (!lines[index].outside && cents > 0 ? index : -1)).filter((index) => index >= 0);
  const pool = eligible.reduce((sum, index) => sum + totals[index], 0);
  if (!(shareCents > 0) || !pool) return totals;
  const taken = allocateCents(Math.min(shareCents, pool), eligible.map((index) => totals[index]));
  eligible.forEach((index, position) => { totals[index] -= taken[position]; });
  return totals;
}

// The quote with its option and resource lines net of the stay discount's shares (and their totals): the figures the contribs capture splits a payment over.
function netOfStayDiscount(quote) {
  const discount = quote && quote.stayDiscount;
  if (!discount || !discount.shares) return quote;
  const priceOf = (lines) => {
    let total = 0;
    for (const line of lines) total += toCents(line.totalPrice);
    return total;
  };
  const optionLines = netStayDiscountLines(quote.optionLines || [], toCents(discount.shares.options || 0));
  const resourceLines = netStayDiscountLines(quote.resourceLines || [], toCents(discount.shares.resources || 0));
  return {
    ...quote,
    optionLines,
    resourceLines,
    optionsTotal: fromCents(toCents(quote.optionsTotal || 0) - priceOf(quote.optionLines || []) + priceOf(optionLines)),
    resourcesTotal: fromCents(toCents(quote.resourcesTotal || 0) - priceOf(quote.resourceLines || []) + priceOf(resourceLines)),
  };
}

module.exports = { stayDiscountColumnsOf, extrasShareCentsOf, storedStayDiscount, netStayDiscountLines, netCentsOfShare, netOfStayDiscount };
