// « Revenu par mois » by the month of the stay's nights (specs/accounting/finance-revenue-by-stay-night.md rules 1-5, 8).
// Pure: each live stay's amount is split over its nights by the booking pace's one night split
// (`spreadOverNights`: the engine's price of each night, split evenly when it is unknown) and added to the months its nights fall in.

const { spreadOverNights } = require('./bookingPace');
const { round2 } = require('../../payments/utils/paymentStatus');

const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const nextMonthMs = (ym) => Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 1);

/**
 * @param {Array<object>} stays pace stays (`startDate`, `endDate`, `nightWeights`, `cancelledOn`, …)
 * @param {string[]} months `YYYY-MM`, the exercise's months
 * @param {string} today ISO day: nights before it are « passées », the night of today is « à venir » (rule 8)
 * @param {(stay: object) => number} amountOf the amount to split (rule 1: the total without tourist tax)
 * @returns {Map<string, { revenue: number, past: number, upcoming: number }>} per month, rounded to the cent once (rule 4)
 */
function nightRevenueMonths(stays, months, today, amountOf) {
  const live = stays.filter((s) => !s.cancelledOn && Math.round(Number(amountOf(s) || 0) * 100) !== 0);
  const todayMs = toMs(today);
  const out = new Map();
  for (const ym of months) {
    const from = toMs(`${ym}-01`);
    const to = nextMonthMs(ym);
    const split = Math.min(Math.max(todayMs, from), to);
    let past = 0;
    let all = 0;
    for (const s of live) {
      const amount = Number(amountOf(s));
      all += spreadOverNights(s, from, to, amount);
      if (split > from) past += spreadOverNights(s, from, split, amount);
    }
    const revenue = round2(all);
    const pastRounded = Math.min(revenue, round2(past));
    out.set(ym, { revenue, past: pastRounded, upcoming: round2(revenue - pastRounded) });
  }
  return out;
}

module.exports = { nightRevenueMonths };
