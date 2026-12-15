// Year-over-year comparison of the Suivi financier's headline figures
// (specs/accounting/finance-revpar-year-over-year.md §3). Pure: the window, the coverage, today and the tracking
// start come in, nothing is read here.
//
// It does not define comparability a second time: the comparable range is the dashboard's
// (yearOverYear.comparableRange, finance-dashboard-redesign rules 17-20). Last year is read at its final
// figure on every comparable month (specs/accounting/finance-last-year-whole-exercise.md rules 1, 6). This
// file only names the outcome — comparable or not, the one reason, the one notice — and shapes each
// figure's comparison.

const yoy = require('./yearOverYear');
const { monthLabel, MONTH_NAMES } = require('../../pricing/utils/financeWindow');

// Rule 23 — « 1er janvier 2027 ».
const { formatDateLongFr: longDate } = require('../../../shared/dateFr');

// The first day of the month after `ym`.
function firstDayAfter(ym) {
  const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

const REASONS = ['noHistory', 'notYetKnown', 'notStarted', 'noPreviousValue', 'noCurrentValue'];

const lastDayOfMonth = (ym) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;

// « d'octobre », « de décembre ».
const monthOf = (ym) => {
  const name = MONTH_NAMES[Number(ym.slice(5, 7)) - 1];
  return /^[aeiouéèh]/.test(name) ? `d'${name}` : `de ${name}`;
};
const monthName = (ym) => MONTH_NAMES[Number(ym.slice(5, 7)) - 1];

// specs/accounting/finance-channels-and-stays.md rule 4 — « d'octobre à décembre », « du mois d'octobre ».
function spanText(from, to) {
  const [a, b] = [from.slice(0, 7), to.slice(0, 7)];
  return a === b ? `sur le mois ${monthOf(a)}` : `${monthOf(a)} à ${monthName(b)}`;
}

/**
 * Rules 4-7 — the comparable range of a window and what the page says about it. The range is clamped to
 * the coverage only (finance-last-year-whole-exercise rule 6); the notice names the coverage reason and/or
 * the stays still to come (rule 7).
 * `asItStood` is the accounting synthesis's opt-in (finance-last-year-whole-exercise rule 8): it keeps its former
 * reading, last year « as it stood » — while that snapshot is unknown only the months already over compare
 * (`notYetKnown`, `comparableFrom`). The dashboard leaves it off.
 * @param {{ window: {from,to}, coverage: string|null, today: string, trackingStart: string|null, asItStood?: boolean }}
 * @returns {{ range, snapshotKnown, knownAt, status: { comparable, reason, notice, months, totalMonths,
 *   complete, comparableFrom, current, previous } }}
 */
function comparisonWindow({ window, coverage, today, trackingStart, asItStood = false }) {
  const snapshotKnown = yoy.lastYearSnapshotKnown(today, trackingStart);
  const natural = yoy.comparableRange(window, coverage);
  const totalMonths = yoy.monthsTouched(window.from, window.to);
  // The dashboard compares the months of the window up to and including the current month, whole on both sides
  // (specs/accounting/finance-channels-and-stays.md rule 1); the synthesis keeps its former reading.
  const monthEnd = lastDayOfMonth(today.slice(0, 7));
  const notStarted = !asItStood && window.from > monthEnd;
  const spanned = !asItStood && window.to > monthEnd ? yoy.comparableRange({ ...window, to: monthEnd }, coverage) : natural;
  let range;
  if (asItStood) range = natural && !snapshotKnown ? yoy.clampToMonthsOver(natural, today) : natural;
  else range = spanned && { ...spanned, totalMonths };
  const base = {
    comparable: false, reason: null, notice: null, months: 0, totalMonths, complete: false,
    comparableFrom: null, current: null, previous: null,
  };
  let status;
  if (!natural || (!asItStood && !notStarted && !range)) {
    status = {
      ...base,
      reason: 'noHistory',
      notice: coverage
        ? `Pas de comparaison avec l'an dernier : les données commencent en ${monthLabel(coverage)}.`
        : "Pas de comparaison avec l'an dernier : aucun séjour enregistré.",
    };
  } else if (notStarted) {
    status = { ...base, reason: 'notStarted', notice: "Pas de comparaison avec l'an dernier : la période n'a pas encore commencé." };
  } else if (!range) {
    // Synthesis only — the first day a part of the window compares: its first month is over, or a year of
    // booking dates is reached (the booking pace's own `comparableFrom`), whichever comes first.
    const monthOver = firstDayAfter(natural.current.from.slice(0, 7));
    const snapshotFrom = yoy.snapshotKnownFrom(trackingStart);
    const bySnapshot = Boolean(snapshotFrom) && snapshotFrom < monthOver;
    const comparableFrom = bySnapshot ? snapshotFrom : monthOver;
    status = {
      ...base,
      reason: 'notYetKnown',
      comparableFrom,
      notice: bySnapshot
        ? `Comparaison avec l'an dernier à partir du ${longDate(comparableFrom)}, avec un an de dates de réservation.`
        : `Comparaison avec l'an dernier une fois le premier mois terminé, à partir du ${longDate(comparableFrom)}.`,
    };
  } else if (asItStood) {
    let notice = null;
    if (!range.complete) {
      const byCoverage = !natural.complete;
      const byMonthsOver = range.months < natural.months;
      const reasons = [
        ...(byCoverage ? [`les données commencent en ${monthLabel(coverage)}`] : []),
        ...(byMonthsOver ? ['un mois en cours se compare une fois terminé'] : []),
      ];
      notice = `Comparé à l'an dernier sur ${range.months} mois sur ${totalMonths} : ${reasons.join(', et ')}.`;
    }
    status = {
      ...base,
      comparable: true,
      notice,
      months: range.months,
      complete: range.complete,
      current: { ...range.current },
      previous: { ...range.previous },
    };
  } else {
    // specs/accounting/finance-channels-and-stays.md rule 4 — the span shorter than the window is said once; the
    // coverage reason joins the same sentence (finance-last-year-whole-exercise rule 7).
    const shorter = range.current.to < window.to;
    let notice = null;
    if (shorter) {
      const byCoverage = !range.complete ? `, les données commençant en ${monthLabel(coverage)}` : '';
      notice = `Comparé à l'an dernier ${spanText(range.current.from, range.current.to)}, mois en cours compris${byCoverage}.`;
    } else if (!range.complete) {
      notice = `Comparé à l'an dernier sur ${range.months} mois sur ${totalMonths} : les données commencent en ${monthLabel(coverage)}.`;
    }
    status = {
      ...base,
      comparable: true,
      notice,
      months: range.months,
      complete: range.complete,
      current: { ...range.current },
      previous: { ...range.previous },
    };
  }
  status.span = status.comparable ? { ...range.current } : null;
  return { range, wholeRange: natural, snapshotKnown, knownAt: yoy.shiftYear(today, -1), status };
}

const notComparable = (unit, reason) => ({ current: null, previous: null, change: null, unit, comparable: false, reason });

// Rule 9 — half away from zero, so +0,05 pt and −0,05 pt round alike; never a « −0 ».
function pointsChange(current, previous) {
  const bp = Math.round(current * 10000) - Math.round(previous * 10000);
  const tenths = Math.sign(bp) * Math.round(Math.abs(bp) / 10);
  return tenths / 10 || 0;
}

/**
 * Rules 8-10 — one figure against last year. `unit`: 'percent' (money, counts, per-night amounts:
 * the change in %, one decimal, yearOverYear.change) or 'points' (a rate: the change in points, one
 * decimal). `status` is comparisonWindow's.
 */
function compare(current, previous, unit, status) {
  if (!status.comparable) return notComparable(unit, status.reason);
  const out = { current, previous, change: null, unit, comparable: false, reason: null };
  if (previous == null || (unit === 'percent' && !(previous > 0))) return { ...out, reason: 'noPreviousValue' };
  if (current == null) return { ...out, reason: 'noCurrentValue' };
  const change = unit === 'points' ? pointsChange(current, previous) : yoy.change(current, previous);
  return { ...out, change, comparable: true };
}

module.exports = { comparisonWindow, compare, pointsChange, firstDayAfter, REASONS };
