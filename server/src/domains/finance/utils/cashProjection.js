/**
 * Cash projection of an exercise (specs/planning/mobile-dashboard-exercise-cash.md rule 18) — the money received and
 * the money still expected for the stays of a window, shaped for the « Trésorerie de l'exercice » card: per
 * month, and as a daily cumulative series the date cursor reads. The client only draws what is returned here.
 *
 * Rules the series rests on:
 *   - a payment received before the exercise starts is counted on its first day; one dated after « now »
 *     (impossible, but never trusted) is counted then;
 *   - an expected payment already late or due now (date past) is counted on today (rule 15) — on the exercise's
 *     last day once the exercise is over; one dated before the exercise starts on its first day;
 *   - what lands after the exercise ends sits in the « après » column, on at most AFTER_DAYS extra days.
 *
 * Last year's receipts (rules 21-22), dates already shifted a year forward, are merged into the same daily series.
 *
 * Pure: rows in, series out.
 */

const { exerciseMonths, MONTH_SHORT } = require('./exerciseOverview');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { change } = require('./yearOverYear');
const { roundMoneyOrZero: round2 } = require('../../../shared/money');

const AFTER_DAYS = 31;
const AFTER_KEY = 'after';

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const dateLabel = (iso) => `${Number(iso.slice(8, 10))} ${MONTH_SHORT[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/**
 * @param {object} input
 * @param {Array<{ date: string, amount: number }>} input.received payments in (refunds negative), any date
 * @param {Array<{ date: string, amount: number, late?: boolean, dueNow?: boolean }>} input.expected expected payments, any date
 * @param {{ from: string, to: string }} input.exercise the exercise the x axis spans
 * @param {{ from: string, to: string }} input.window the page's window (months outside it are dimmed)
 * @param {string} input.today
 * @param {{ from: string, to: string, since: string|null, received: Array<{ date: string, amount: number }>,
 *   compared: Array<{ date: string, amount: number }>|null }} [input.previous]
 *   last year's receipts shifted one year forward and the first and last day of its line. Known for a part of the window
 *   only: `since`, the month it is known from, and `compared`, this year's receipts over the same months (else null)
 */
function buildCashProjection({ received, expected, exercise, window: win, today, previous = null }) {
  const { from, to } = exercise;
  const span = daysBetween(from, to) + 1;
  const afterEnd = addDaysToIsoDate(to, AFTER_DAYS);
  // « Now » is today, or the exercise's last day once the exercise is over: what is late or due now is counted
  // there, inside the plot, and the solid line ends there.
  const now = today > to ? to : today;
  const isNow = (p) => Boolean(p.late || p.dueNow || p.date < today);
  const lateAmount = round2(expected.filter((p) => p.late).reduce((n, p) => n + p.amount, 0));

  const place = (iso) => (iso < from ? from : iso);
  const events = [
    ...received.map((p) => ({ date: place(p.date > now ? now : p.date), received: p.amount, expected: 0 })),
    ...expected.map((p) => ({ date: place(isNow(p) ? now : p.date), received: 0, expected: p.amount })),
  ].map((e) => ({ ...e, date: e.date > afterEnd ? afterEnd : e.date }));
  const lastYear = (previous ? previous.received : []).map((p) => {
    const date = p.date < previous.from ? previous.from : p.date;
    return { date: date > previous.to ? previous.to : date, amount: p.amount };
  });

  const compared = ((previous && previous.compared) || []).map((p) => {
    const date = p.date > now ? now : p.date;
    return { date: date < previous.from ? previous.from : date, amount: p.amount };
  });

  const months = exerciseMonths(from, to).map((m) => ({
    key: m.month, label: m.short, title: m.label, x: daysBetween(from, `${m.month}-01` < from ? from : `${m.month}-01`),
    received: 0, expected: 0, previous: previous && m.month >= previous.from.slice(0, 7) && m.month <= previous.to.slice(0, 7) ? 0 : null, inWindow: `${m.month}-01` <= win.to && `${m.month}-31` >= win.from,
  }));
  const hasAfter = events.some((e) => e.date > to);
  if (hasAfter) months.push({ key: AFTER_KEY, label: 'après', title: 'Après l\'exercice', x: span, received: 0, expected: 0, previous: null, inWindow: true });
  const monthOf = (iso) => months.find((m) => m.key === (iso > to ? AFTER_KEY : iso.slice(0, 7)));
  for (const e of events) {
    const m = monthOf(e.date);
    m.received = round2(m.received + e.received);
    m.expected = round2(m.expected + e.expected);
  }
  for (const e of lastYear) {
    const m = monthOf(e.date);
    m.previous = round2(m.previous + e.amount);
  }
  let running = 0;
  let runningReceived = 0;
  for (const m of months) {
    running = round2(running + m.received + m.expected);
    runningReceived = round2(runningReceived + m.received);
    m.cumulative = running;
    m.receivedCumulative = runningReceived;
  }

  const moved = new Map();
  const slotOf = (date) => {
    if (!moved.has(date)) moved.set(date, { received: 0, expected: 0, previous: 0, compared: 0 });
    return moved.get(date);
  };
  for (const e of events) {
    const slot = slotOf(e.date);
    slot.received = round2(slot.received + e.received);
    slot.expected = round2(slot.expected + e.expected);
  }
  for (const e of lastYear) {
    const slot = slotOf(e.date);
    slot.previous = round2(slot.previous + e.amount);
  }
  for (const e of compared) {
    const slot = slotOf(e.date);
    slot.compared = round2(slot.compared + e.amount);
  }
  // The anchors give the curve its start, the today marker and its end, even on days with no movement.
  const anchors = [from, to, now >= from ? now : null].filter(Boolean);
  if (previous) {
    anchors.push(previous.from, previous.to);
    // The day after « now », and after last year's line, has its own point: a cursor set later never reads what stops there.
    for (const d of [now, previous.to]) if (d >= from && d < to) anchors.push(addDaysToIsoDate(d, 1));
  }
  for (const a of anchors) slotOf(a);

  let cumulative = 0;
  let receivedCumulative = 0;
  let previousCumulative = 0;
  let comparedCumulative = 0;
  const daily = [...moved.keys()].sort().map((date) => {
    const slot = moved.get(date);
    cumulative = round2(cumulative + slot.received + slot.expected);
    receivedCumulative = round2(receivedCumulative + slot.received);
    previousCumulative = round2(previousCumulative + slot.previous);
    comparedCumulative = round2(comparedCumulative + slot.compared);
    const yearBefore = previous && date >= previous.from && (date <= previous.to || previous.to === to) ? previousCumulative : null;
    return {
      date, label: dateLabel(date), x: Math.min(daysBetween(from, date), span + AFTER_DAYS),
      received: slot.received, expected: slot.expected,
      cumulative, receivedCumulative, expectedCumulative: round2(cumulative - receivedCumulative),
      solid: date <= now ? receivedCumulative : null,
      dashed: date >= now ? cumulative : null,
      previous: yearBefore,
      // Up to today only: this year is not over after it. Last year known in part: both years over the same months.
      previousChange: yearBefore != null && date <= today ? change(previous.since ? comparedCumulative : receivedCumulative, yearBefore) : null,
      compared: yearBefore != null && previous.since && date <= today ? comparedCumulative : null,
    };
  });

  const end = daily[daily.length - 1].date;

  return {
    today,
    todayLabel: dateLabel(today),
    todayMonth: today < from || today > to ? null : today.slice(0, 7),
    todayX: Math.max(0, Math.min(daysBetween(from, today), span)),
    from, to, end, endLabel: dateLabel(end), endCaption: end > to ? `Une fois toutes les échéances reçues (${dateLabel(end)})` : 'À la fin de l\'exercice',
    xMax: hasAfter ? span + AFTER_DAYS : span,
    total: round2(cumulative),
    empty: events.length === 0,
    lateAmount,
    previousSince: previous && previous.since ? exerciseMonths(`${previous.since}-01`, `${previous.since}-01`)[0].label : null,
    months,
    daily,
  };
}

module.exports = { buildCashProjection, dateLabel, AFTER_DAYS };
