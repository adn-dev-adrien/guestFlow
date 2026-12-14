/**
 * What the Suivi financier derives from the entries of the plugins' activity cards (specs/accounting/finance-internal-cash-and-plugin-activity.md
 * rules 9, 11-12): window totals, the months of the exercise, the cumulative curve. Pure — a plugin gives dated money movements, the core adds them
 * up; nothing here knows a plugin.
 *
 *   entriesOf(cards, { from, to })        → the entries of these cards dated within [from, to]
 *   totalsOf(entries)                     → { revenue, revenueHt, internalCash, collected, toCollect, toCollectCount }
 *   htCollectionOf(entries)               → { total, collected } HT of these entries, per entry (specs/accounting/finance-ht-collection-and-last-year-line.md rule 13)
 *   monthsOf(entries, today)              → Map('YYYY-MM' → { revenue, revenueHt, internalCash, past, upcoming })
 *   cumulativeAt(entries, day)            → Σ revenue of the entries dated on or before `day`
 *   rowsOf(cards, field, { from, to })    → the detail table lines of one figure (`internalCash`, `collected`, `toCollect`, or every entry)
 */

const { roundMoneyOrZero: round2 } = require('../../../shared/money');

const inRange = (entry, from, to) => entry.date >= from && entry.date <= to;

function entriesOf(cards, { from, to }) {
  return cards.flatMap((card) => card.entries.map((entry) => ({ ...entry, cardId: card.id, cardName: card.name })))
    .filter((entry) => inRange(entry, from, to));
}

function totalsOf(entries) {
  const sum = (field) => round2(entries.reduce((n, e) => n + e[field], 0));
  return {
    revenue: sum('revenue'),
    revenueHt: sum('revenueHt'),
    internalCash: sum('internalCash'),
    collected: sum('collected'),
    toCollect: sum('toCollect'),
    toCollectCount: entries.filter((e) => e.toCollect > 0).length,
  };
}

// Rule 13 — an entry's HT collected is its HT in the proportion of what was collected; an entry never leaves a negative remainder (an overpayment is
// fully collected, a refund lowers the total and the collected, never raises what remains).
function htCollectionOf(entries) {
  let total = 0;
  let collected = 0;
  for (const e of entries) {
    const collectedHt = e.revenue !== 0 ? (e.revenueHt * e.collected) / e.revenue : 0;
    const remainingHt = Math.max(0, e.revenueHt - Math.max(0, collectedHt));
    total += e.revenueHt;
    collected += e.revenueHt - remainingHt;
  }
  return { total: round2(total), collected: round2(collected) };
}

function monthsOf(entries, today) {
  const months = new Map();
  for (const entry of entries) {
    const key = entry.date.slice(0, 7);
    const month = months.get(key) || { revenue: 0, revenueHt: 0, internalCash: 0, past: 0, upcoming: 0 };
    month.revenue += entry.revenue;
    month.revenueHt += entry.revenueHt;
    month.internalCash += entry.internalCash;
    if (entry.date <= today) month.past += entry.revenue; else month.upcoming += entry.revenue;
    months.set(key, month);
  }
  for (const month of months.values()) {
    Object.keys(month).forEach((k) => { month[k] = round2(month[k]); });
  }
  return months;
}

const cumulativeAt = (entries, day) => round2(entries.filter((e) => e.date <= day).reduce((n, e) => n + e.revenue, 0));

const FIELD_OF_TILE = { internalCash: 'internalCash', collected: 'collected', toCollect: 'toCollect' };

/** One line per movement of `field` (every entry for 'units'); the line's amount is the figure itself, a refund negative. */
function rowsOf(cards, tile, { from, to }) {
  const field = FIELD_OF_TILE[tile] || 'revenue';
  return entriesOf(cards, { from, to })
    .filter((e) => (FIELD_OF_TILE[tile] ? e[field] !== 0 : true))
    .map((e) => ({
      date: e.date,
      ref: e.cardId,
      refLabel: e.label || e.cardName,
      link: typeof e.ref === 'string' && /^\/[A-Za-z0-9\-_/]*$/.test(e.ref) ? e.ref : null,
      cardName: e.cardName,
      nature: e.nature,
      amount: e[field],
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

module.exports = { entriesOf, totalsOf, htCollectionOf, monthsOf, cumulativeAt, rowsOf };
