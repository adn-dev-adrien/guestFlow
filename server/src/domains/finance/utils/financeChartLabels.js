// « Revenu par mois » written without hover (specs/accounting/finance-dashboard-redesign.md rule 44): which
// month carries its total above its column, on which segment, and the compact French text. Pure.

// A total smaller than this share of the tallest column is left to the tooltip: its label would sit
// on the axis, against its neighbours'.
const LABEL_MIN_SHARE = 0.06;

// « 805 », « 8,2 k », « 12 k » — a value written on a chart mark, unit given by the chart.
function compactAmount(n) {
  const num = Number(n) || 0;
  if (Math.abs(num) < 1000) return String(Math.round(num));
  const k = Math.round(num / 100) / 10;
  return `${String(k).replace('.', ',')} k`;
}

/**
 * @param {Array<{ revenue: number, upcoming: number }>} months
 * @returns the same months with `totalLabel` (string, '' when not written) and `labelOn`
 *   ('cash' when the month carries a caisse interne segment, 'upcoming' when it has some à venir — the top of its stack —, 'past', or null).
 */
function labelRevenueMonths(months) {
  const tallest = Math.max(0, ...months.map((m) => m.revenue));
  return months.map((m) => {
    const labelled = m.revenue > 0 && m.revenue >= tallest * LABEL_MIN_SHARE;
    return {
      ...m,
      totalLabel: labelled ? compactAmount(m.revenue) : '',
      // The total stands on the top of the stack: the caisse interne segment when the month has one (specs/accounting/finance-internal-cash-and-plugin-activity.md rule 7).
      labelOn: labelled ? (m.internalCash > 0 ? 'cash' : (m.upcoming > 0 ? 'upcoming' : 'past')) : null,
    };
  });
}

module.exports = { labelRevenueMonths, compactAmount, LABEL_MIN_SHARE };
