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
const { monthLabel } = require('./financeWindow');

const REASONS = ['noHistory', 'notYetKnown', 'noPreviousValue', 'noCurrentValue'];

/**
 * Rules 4-7 — the comparable range of a window and what the page says about it. The range is clamped to
 * the coverage only (finance-last-year-whole-exercise rule 6); the notice names the coverage reason and/or
 * the stays still to come (rule 7).
 * @param {{ window: {from,to}, coverage: string|null, today: string, trackingStart: string|null }}
 * @returns {{ range, snapshotKnown, knownAt, status: { comparable, reason, notice, months, totalMonths,
 *   complete, comparableFrom, current, previous } }}
 */
function comparisonWindow({ window, coverage, today, trackingStart }) {
  const snapshotKnown = yoy.lastYearSnapshotKnown(today, trackingStart);
  const range = yoy.comparableRange(window, coverage);
  const totalMonths = yoy.monthsTouched(window.from, window.to);
  const base = {
    comparable: false, reason: null, notice: null, months: 0, totalMonths, complete: false,
    comparableFrom: null, current: null, previous: null,
  };
  let status;
  if (!range) {
    status = {
      ...base,
      reason: 'noHistory',
      notice: coverage
        ? `Pas de comparaison avec l'an dernier : les données commencent en ${monthLabel(coverage)}.`
        : "Pas de comparaison avec l'an dernier : aucun séjour enregistré.",
    };
  } else {
    // Rule 7 — « sur N mois sur M » is said here, once, never in the pills (finance-revpar-year-over-year rule 27).
    const reasons = [
      ...(range.complete ? [] : [`les données commencent en ${monthLabel(coverage)}`]),
      ...(window.to >= today ? ['les mois à venir ne comptent que les séjours déjà réservés'] : []),
    ];
    let notice = null;
    if (!range.complete) notice = `Comparé à l'an dernier sur ${range.months} mois sur ${totalMonths} : ${reasons.join(', et ')}.`;
    else if (reasons.length) notice = 'Année en cours : les mois à venir ne comptent que les séjours déjà réservés.';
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
  return { range, snapshotKnown, knownAt: yoy.shiftYear(today, -1), status };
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

module.exports = { comparisonWindow, compare, pointsChange, REASONS };
