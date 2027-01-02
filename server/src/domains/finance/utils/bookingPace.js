// Booking pace — « réservations à date » against the same date last year (specs/pricing/booking-pace.md §3).
// Pure: every function takes plain stays and ISO dates, no database.
//
// A stay is `{ propertyId, startDate, endDate, totalSejour, bookedOn, cancelledOn }`, dates as
// YYYY-MM-DD. `bookedOn` is the day its fiche was created (rule 1); `cancelledOn` is null for a stay
// still booked. The list of a month also reads `{ id, clientName, platform, amountMissing }`.

const { shiftYear, shiftMonth, change, snapshotKnownFrom } = require('./yearOverYear');
const { formatDateLongFr } = require('../../../shared/dateFr');
const { nightKeys } = require('./financeOccupancy');
const fiscalYear = require('./fiscalYear');

const DAY = 86400000;
const METRICS = ['reservations', 'nights', 'revenue'];
const MONTHS_AHEAD = 12;
const LEAD_DAYS = 270;
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const CURVE_STEP = 3;
const TONE_THRESHOLD = 0.05;

const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso, n) => new Date(toMs(iso) + n * DAY).toISOString().slice(0, 10);
const { roundMoneyStrict: round2 } = require('../../../shared/money');
const round4 = (n) => Math.round(n * 10000) / 10000;
const nightsOf = (s) => Math.max(0, Math.round((toMs(s.endDate) - toMs(s.startDate)) / DAY));

// Rule 2 — booked on or before `date`, and not cancelled on or before it.
function isOnBooks(stay, date) {
  if (!stay.bookedOn || stay.bookedOn > date) return false;
  return !(stay.cancelledOn && stay.cancelledOn <= date);
}

// Rule 2 of specs/accounting/finance-revenue-by-stay-night.md — the stay's `nightWeights` ([{ date, price }], the engine's
// price of each night) are valid when they are exactly the stay's nights and their sum is positive.
function validWeights(stay, total) {
  const w = stay.nightWeights;
  if (!Array.isArray(w) || w.length !== total) return null;
  let sum = 0;
  for (let i = 0; i < total; i += 1) {
    if (!w[i] || w[i].date !== addDays(stay.startDate, i)) return null;
    const price = Number(w[i].price);
    if (!Number.isFinite(price) || price < 0) return null;
    sum += price;
  }
  return sum > 0 ? sum : null;
}

// Rule 3 — the « CA des nuits »: `amount` spread over the stay's nights in proportion to the engine's price of
// each night (split evenly when the stored prices do not describe the stay's nights), the share of those in
// [fromMs, toExclusiveMs); a stay without a night counts whole where it starts. The one night split of
// the app: the dashboard's revenue of the nights reads it too (specs/accounting/finance-dashboard-redesign.md rule 53).
function spreadOverNights(stay, fromMs, toExclusiveMs, amount) {
  const start = toMs(stay.startDate);
  const total = nightsOf(stay);
  if (total === 0) return start >= fromMs && start < toExclusiveMs ? amount : 0;
  const weightSum = validWeights(stay, total);
  if (weightSum) {
    let inside = 0;
    for (const n of stay.nightWeights) {
      const ms = toMs(n.date);
      if (ms >= fromMs && ms < toExclusiveMs) inside += Number(n.price);
    }
    return (amount * inside) / weightSum;
  }
  const nights = Math.max(0, Math.round((Math.min(toMs(stay.endDate), toExclusiveMs) - Math.max(start, fromMs)) / DAY));
  return (amount * nights) / total;
}

/** `amount` spread over the stay's nights, the share of its nights in [from, to] (ISO days, to inclusive). */
function revenueOfNights(stay, from, to, amount) {
  return spreadOverNights(stay, toMs(from), toMs(to) + DAY, amount);
}

function monthLengthMs(ym) {
  const [y, m] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
  return Date.UTC(y, m, 1) - Date.UTC(y, m - 1, 1);
}

// The whole stay, for the pickup chips (rule 12).
function wholeValue(stay, metric) {
  if (metric === 'reservations') return 1;
  if (metric === 'nights') return nightsOf(stay);
  return Number(stay.totalSejour || 0);
}

const roundFor = (metric, v) => (metric === 'revenue' ? round2(v) : Math.round(v));

// Rule 3 — the value of the stays `live` (already on the books at the date asked) over [from, to]: arrivals
// (réservations), distinct nights (nuits, specs/accounting/finance-dashboard-redesign.md rule 35 — an iCal duplicate of a
// booking already on the books adds no night) or the total spread over the nights (CA des nuits).
function valueOver(live, from, to, metric) {
  if (metric === 'nights') return nightKeys(live, from, to).size;
  let v = 0;
  for (const s of live) {
    if (metric === 'reservations') v += s.startDate >= from && s.startDate <= to ? 1 : 0;
    else v += revenueOfNights(s, from, to, Number(s.totalSejour || 0));
  }
  return v;
}

const monthValue = (live, ym, metric) => valueOver(live, `${ym}-01`, lastDayOf(ym), metric);

/** The value on the books at `at` for the stays arriving or sleeping in [from, to]. */
function onBooksOver(stays, from, to, at, metric) {
  return roundFor(metric, valueOver(stays.filter((s) => isOnBooks(s, at)), from, to, metric));
}

function monthsFrom(today, count) {
  const first = today.slice(0, 7);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const y = Number(first.slice(0, 4)) + Math.floor((Number(first.slice(5, 7)) - 1 + i) / 12);
    const m = ((Number(first.slice(5, 7)) - 1 + i) % 12) + 1;
    out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

// Rule 8 — the earliest creation day is the initial import, where every stay booked before GuestFlow
// landed at once: booking dates are trusted from the day after.
function paceStartOf(stays) {
  let min = null;
  for (const s of stays) if (s.bookedOn && (min == null || s.bookedOn < min)) min = s.bookedOn;
  return min ? addDays(min, 1) : null;
}

const FR_SHORT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const FR_NUMBER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const FR_MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const FR_TICK = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const shortDate = (iso) => FR_SHORT.format(new Date(toMs(iso)));
const monthLabel = (ym) => FR_MONTH.format(new Date(toMs(`${ym}-01`)));
// « oct. », with the year on January and on the first month of the chart: « janv. 27 ».
const monthTick = (ym, first) => {
  const t = FR_TICK.format(new Date(toMs(`${ym}-01`)));
  return ym.endsWith('-01') || first ? `${t} ${ym.slice(2, 4)}` : t;
};
// specs/accounting/finance-revpar-year-over-year.md rule 23 — « 1er janvier 2027 », the dashboard's own wording.
const longDate = formatDateLongFr;

const unitWord = (metric, n) => {
  if (metric === 'revenue') return '€';
  const one = Math.round(n) <= 1;
  if (metric === 'nights') return one ? 'nuit' : 'nuits';
  return one ? 'réservation' : 'réservations';
};
// « 324 » (« 324 € » for the money), the unit left out where the sentence already names it.
const bare = (metric, v) => `${FR_NUMBER.format(Math.round(v))}${metric === 'revenue' ? ' €' : ''}`;
// « 29 nuits », « 29 réservations », « 1 250 € ».
const withUnit = (metric, v) => (metric === 'revenue' ? bare(metric, v) : `${bare(metric, v)} ${unitWord(metric, v)}`);
const booked = (metric, v) => (metric === 'nights' ? `${bare(metric, v)} ${Math.round(v) > 1 ? 'nuits réservées' : 'nuit réservée'}` : withUnit(metric, v));

function toneOf(delta, deltaPct) {
  if (deltaPct == null) return delta > 0 ? 'success' : 'neutral';
  if (deltaPct > TONE_THRESHOLD) return 'success';
  if (deltaPct < -TONE_THRESHOLD) return 'error';
  return 'neutral';
}

const lastDayOf = (ym) => addDays(`${ym}-01`, Math.round(monthLengthMs(ym) / DAY) - 1);

// Rule 1 — the horizon: « fy » is the exercise holding today (closing month `endMonth`), « rolling » the twelve months from today's.
function horizonOf(kind, today, endMonth) {
  if (kind === 'rolling') {
    const months = monthsFrom(today, MONTHS_AHEAD);
    return { kind, label: '12 prochains mois', from: `${months[0]}-01`, to: lastDayOf(months[months.length - 1]), months };
  }
  const fy = fiscalYear.containing(endMonth, today);
  const months = monthsFrom(fy.from, MONTHS_AHEAD);
  return { kind: 'fy', label: `Exercice ${fy.label}`, from: fy.from, to: fy.to, months };
}

const horizonChoices = (today, endMonth) => ['fy', 'rolling'].map((kind) => {
  const { label } = horizonOf(kind, today, endMonth);
  return { kind, label };
});

// Rule 3 — the sentence, its tone and its badge over the horizon's `rows`.
function answerOf({ rows, today, metric, comparableFrom, comparableAsOf }) {
  const day = shortDate(today);
  const comparable = rows.filter((r) => r.sameTimeLastYear != null);
  const scope = comparable.length ? comparable : rows;
  const sum = (key) => roundFor(metric, scope.reduce((n, r) => n + (r[key] || 0), 0));
  const current = sum('current');
  const withFinal = scope.filter((r) => r.lastYearFinal != null);
  const final = withFinal.length ? roundFor(metric, withFinal.reduce((n, r) => n + r.lastYearFinal, 0)) : null;
  if (!comparable.length) {
    const money = metric === 'revenue';
    return {
      tone: 'neutral',
      title: `${money ? `${bare(metric, current)} de CA des nuits` : booked(metric, current)} au ${day}`,
      change: null,
      text: final != null
        ? `L'an dernier a fini à ${withUnit(metric, final)}${withFinal.length < scope.length ? ` sur ${plural(withFinal.length, 'mois connu', 'mois connus')}` : ''}.`
        : '',
      notice: !comparableAsOf && comparableFrom
        ? `La comparaison à la même date s'affichera à partir du ${longDate(comparableFrom)} : il faut un an de dates de réservation. D'ici là, la courbe de l'an dernier ne part que de cette date.`
        : null,
      figures: { current, sameTimeLastYear: null, delta: null, final },
      scopeMonths: scope.map((r) => r.month),
    };
  }
  const previous = sum('sameTimeLastYear');
  const delta = roundFor(metric, current - previous);
  const deltaPct = previous > 0 ? round4((current - previous) / previous) : null;
  const tone = toneOf(delta, deltaPct);
  const lead = { success: 'En avance sur', error: 'En retard sur', neutral: 'Au même niveau que' }[tone];
  const partial = comparable.length < rows.length;
  let text = `${partial ? `Sur ${plural(comparable.length, 'mois comparable', 'mois comparables')}, au` : 'Au'} ${day} : ${booked(metric, current)}, contre ${bare(metric, previous)} l'an dernier à la même date.`;
  if (final != null) {
    text += ` L'an dernier a fini à ${bare(metric, final)}`;
    text += final > 0 ? ` : déjà ${Math.round((current / final) * 100)} % atteints.` : '.';
  }
  return {
    tone,
    title: `${lead} l'an dernier à la même date`,
    change: change(current, previous),
    text,
    notice: null,
    figures: { current, sameTimeLastYear: previous, delta, final },
    scopeMonths: scope.map((r) => r.month),
  };
}

// Rule 6 — the écart drawn above a month's bar; a month already over, or not comparable, carries none.
function deltaLabel(metric, delta, past) {
  if (past || delta == null) return '';
  if (delta === 0) return '=';
  const n = bare(metric, Math.abs(delta));
  return delta > 0 ? `▲ +${n}` : `▼ −${n}`;
}

const capitalise = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function rowAria(metric, r) {
  const parts = [`${capitalise(r.label)} : ${booked(metric, r.current)}`];
  if (r.sameTimeLastYear != null) parts.push(`l'an dernier à la même date ${bare(metric, r.sameTimeLastYear)}`);
  if (r.lastYearFinal != null) parts.push(`l'an dernier au final ${bare(metric, r.lastYearFinal)}`);
  return parts.join(', ');
}

// Contiguous runs of months as day ranges: a value over a run equals the sum of its months (arrivals, distinct
// nights and nights' revenue all add up month by month), and a run is read in one pass (review of 2026-12-07).
function runsOf(months) {
  const runs = [];
  for (const ym of [...months].sort()) {
    const last = runs[runs.length - 1];
    if (last && shiftMonthBy(last.toMonth, 1) === ym) last.toMonth = ym;
    else runs.push({ fromMonth: ym, toMonth: ym });
  }
  return runs.map((r) => ({ from: `${r.fromMonth}-01`, to: lastDayOf(r.toMonth) }));
}
const shiftMonthBy = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// Rule 2 — the on-books value of the months `months` at `at`. `stays` are expected pre-filtered to those touching the months.
function valueAt(stays, months, at, metric) {
  const live = stays.filter((s) => isOnBooks(s, at));
  let v = 0;
  for (const run of runsOf(months)) v += valueOver(live, run.from, run.to, metric);
  return roundFor(metric, v);
}

const touching = (stays, months) => {
  const runs = runsOf(months);
  return stays.filter((s) => runs.some((r) => s.endDate > r.from && s.startDate <= r.to));
};

function buildRows({ stays, months, today, metric, coverageMonth, comparableAsOf, lastYearDay }) {
  const liveToday = stays.filter((s) => isOnBooks(s, today));
  const liveLastYear = comparableAsOf ? stays.filter((s) => isOnBooks(s, lastYearDay)) : [];
  const rows = months.map((month, i) => {
    const lastYearMonth = shiftMonth(month, -1);
    const covered = Boolean(coverageMonth) && lastYearMonth >= coverageMonth;
    const current = roundFor(metric, monthValue(liveToday, month, metric));
    const lastYearFinal = covered ? roundFor(metric, monthValue(liveToday, lastYearMonth, metric)) : null;
    const sameTimeLastYear = covered && comparableAsOf ? roundFor(metric, monthValue(liveLastYear, lastYearMonth, metric)) : null;
    const delta = sameTimeLastYear == null ? null : Math.round(current) - Math.round(sameTimeLastYear);
    const deltaPct = sameTimeLastYear > 0 ? round4((current - sameTimeLastYear) / sameTimeLastYear) : null;
    const past = month < today.slice(0, 7);
    return {
      month, past, label: monthLabel(month), tick: monthTick(month, i === 0),
      current, sameTimeLastYear, lastYearFinal, delta,
      tone: delta == null ? 'neutral' : toneOf(delta, deltaPct),
      deltaLabel: deltaLabel(metric, delta, past),
      figures: lastYearFinal == null ? bare(metric, current) : `${bare(metric, current)} / ${bare(metric, lastYearFinal)}`,
    };
  });
  // The bullets share one scale: the largest of booked / final over the rows.
  const scale = Math.max(0, ...rows.map((r) => Math.max(r.current, r.lastYearFinal || 0)));
  const pct = (v) => (v == null ? null : scale > 0 ? Math.min(100, Math.round((v / scale) * 100)) : 0);
  return rows.map((r) => ({
    ...r,
    bar: { final: pct(r.lastYearFinal), current: pct(r.current), tick: pct(r.sameTimeLastYear) },
    ariaLabel: rowAria(metric, r),
  }));
}

// Rules 4-5 — the cumulative value by booking date over `months`: this year up to today, last year (each
// date shifted one year) only from the date its booking dates are trusted.
function buildCurve({ stays, months, today, metric, coverageMonth, paceStart, answerFigures, tone, scopeMonths }) {
  const from = `${months[0]}-01`;
  const to = lastDayOf(months[months.length - 1]);
  // Both horizons hold today, so the window always does too.
  const start = addDays(from, -LEAD_DAYS);
  const dates = new Set([today, to]);
  for (let d = start; d < to; d = addDays(d, CURVE_STEP)) dates.add(d);
  // Review of 2026-12-07 — the curve speaks of the answer's months: the comparable ones once there is a comparison, else all.
  const lineMonths = scopeMonths && scopeMonths.length ? scopeMonths : months;
  const coveredLastYear = lineMonths.filter((m) => Boolean(coverageMonth) && shiftMonth(m, -1) >= coverageMonth).map((m) => shiftMonth(m, -1));
  const ownStays = touching(stays, lineMonths);
  const lastYearStays = coveredLastYear.length ? touching(stays, coveredLastYear) : [];
  const points = [...dates].sort().map((date) => {
    const lastYearAt = shiftYear(date, -1);
    return {
      date,
      current: date <= today && (!paceStart || date >= paceStart) ? valueAt(ownStays, lineMonths, date, metric) : null,
      lastYear: coveredLastYear.length && paceStart && lastYearAt >= paceStart ? valueAt(lastYearStays, coveredLastYear, lastYearAt, metric) : null,
    };
  });
  const final = answerFigures.final;
  const gapDelta = answerFigures.delta;
  return {
    from: start, to, today, stayFrom: from, points,
    finalLastYear: final,
    finalLabel: final == null ? null : bare(metric, final),
    gap: answerFigures.sameTimeLastYear == null ? null : {
      current: answerFigures.current,
      lastYear: answerFigures.sameTimeLastYear,
      label: Math.round(gapDelta) === 0 ? '=' : `${gapDelta > 0 ? '+' : '−'}${bare(metric, Math.abs(gapDelta))}`,
      tone,
    },
  };
}

// Rule 12 — net pickup over (asOf − days, asOf], for stays arriving after asOf (within `range` when given).
function pickupOver(stays, asOf, days, metric, range = null) {
  const from = addDays(asOf, -days);
  let v = 0;
  for (const s of stays) {
    if (!(s.startDate > asOf)) continue;
    if (range && (s.startDate < range.from || s.startDate > range.to)) continue;
    if (s.bookedOn && s.bookedOn > from && s.bookedOn <= asOf) v += wholeValue(s, metric);
    if (s.cancelledOn && s.cancelledOn > from && s.cancelledOn <= asOf) v -= wholeValue(s, metric);
  }
  return roundFor(metric, v);
}

function context({ stays, today, coverageMonth }) {
  const lastYearDay = shiftYear(today, -1);
  const paceStart = paceStartOf(stays);
  const comparableAsOf = Boolean(paceStart) && lastYearDay >= paceStart;
  // specs/accounting/finance-revpar-year-over-year.md rule 22 — the first day `comparableAsOf` holds (29 February → 1 March).
  const comparableFrom = snapshotKnownFrom(paceStart);
  return { stays, today, coverageMonth, lastYearDay, paceStart, comparableAsOf, comparableFrom };
}

function scopeOf(ctx, metric, months) {
  const rows = buildRows({ ...ctx, months, metric });
  const answer = answerOf({ rows, today: ctx.today, metric, comparableFrom: ctx.comparableFrom, comparableAsOf: ctx.comparableAsOf });
  const curve = buildCurve({ ...ctx, months, metric, answerFigures: answer.figures, tone: answer.tone, scopeMonths: answer.scopeMonths });
  const { figures, scopeMonths, ...shown } = answer;
  return { rows, answer: shown, curve };
}

/**
 * Rules 1-8 — the horizon's answer, curve, one row per month and the pickup. `coverageMonth`
 * (YYYY-MM, finance-dashboard-redesign rule 17) says from when last year's stays exist at all;
 * `null` → nothing of last year is shown.
 */
function buildPace({ stays, today, metric, coverageMonth, horizon = 'fy', endMonth = 12 }) {
  const ctx = context({ stays, today, coverageMonth });
  const h = horizonOf(horizon, today, endMonth);
  const { rows, answer, curve } = scopeOf(ctx, metric, h.months);
  const range = { from: h.from, to: h.to };
  const lastYearRange = { from: shiftYear(h.from, -1), to: shiftYear(h.to, -1) };
  const earliestBooked = ctx.paceStart ? addDays(ctx.paceStart, -1) : null;
  const pickup = {};
  for (const days of [7, 30]) {
    const lastYearKnown = Boolean(earliestBooked) && addDays(ctx.lastYearDay, -days) >= earliestBooked;
    pickup[`last${days}`] = {
      current: pickupOver(stays, today, days, metric, range),
      lastYear: lastYearKnown ? pickupOver(stays, ctx.lastYearDay, days, metric, lastYearRange) : null,
    };
  }
  return {
    asOf: today,
    horizon: { kind: h.kind, label: h.label, from: h.from, to: h.to },
    horizons: horizonChoices(today, endMonth),
    metric,
    comparable: ctx.comparableAsOf,
    comparableFrom: ctx.comparableFrom,
    answer,
    curve,
    months: rows,
    pickup,
  };
}

// Rule 10 — one of the two lists of a month: the stays on the books today that the month's bar counts
// (`metric`: an arrival in the month for « réservations », else at least one night in it).
function monthList({ stays, month, today, metric, label, bookingTrustedFrom, emptyText }) {
  const first = `${month}-01`;
  const after = addDays(lastDayOf(month), 1);
  const nightsIn = (s) => Math.max(0, nightsOf({ startDate: s.startDate < first ? first : s.startDate, endDate: s.endDate > after ? after : s.endDate }));
  const counted = (s) => (metric === 'reservations' ? s.startDate.slice(0, 7) === month : nightsIn(s) > 0);
  // A stay of the cancellation ledger has no fiche (no id): it is cancelled, never listed.
  const listed = stays.filter((s) => s.id != null && isOnBooks(s, today) && counted(s))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);
  const rows = listed.map((s) => {
    const total = nightsOf(s);
    const inside = nightsIn(s);
    // The booking date is one only from the day it is trusted and up to the arrival (a stay entered afterwards has none).
    const dated = bookingTrustedFrom && s.bookedOn >= bookingTrustedFrom && s.bookedOn <= s.startDate;
    const year = dated && s.bookedOn.slice(0, 4) !== s.startDate.slice(0, 4) ? ` ${s.bookedOn.slice(0, 4)}` : '';
    return {
      id: s.id,
      clientName: s.clientName || 'Client inconnu',
      platform: s.platform || null,
      datesLabel: `${shortDate(s.startDate)} → ${shortDate(s.endDate)}`,
      nightsLabel: inside < total ? `${inside} de ses ${plural(total, 'nuit', 'nuits')} ce mois-ci` : plural(total, 'nuit', 'nuits'),
      bookedLabel: dated ? `réservé le ${shortDate(s.bookedOn)}${year}` : null,
      amount: s.totalSejour,
      amountMissing: Boolean(s.amountMissing),
    };
  });
  return {
    label,
    countLabel: plural(rows.length, 'séjour', 'séjours'),
    total: round2(rows.reduce((n, r) => n + Number(r.amount || 0), 0)),
    emptyText: rows.length ? null : emptyText,
    rows,
  };
}

/**
 * Rule 10 — the stays of `month` and of the same month a year earlier. `coverageMonth` as in `buildPace`;
 * `bookingTrustedFrom` is the whole estate's tracking start, so a stay never loses its date under a logement filter.
 */
function buildMonthStays({ stays, month, today, metric, coverageMonth, endMonth, bookingTrustedFrom }) {
  const lastYear = shiftMonth(month, -1);
  const name = monthLabel(month).split(' ')[0];
  const common = { stays, today, metric, bookingTrustedFrom };
  return {
    month,
    title: `Séjours ${/^[aeiouy]/.test(name) ? "d'" : 'de '}${name}`,
    thisYear: monthList({ ...common, month, label: `Exercice ${fiscalYear.containing(endMonth, `${month}-01`).label} · ${monthLabel(month)}`, emptyText: 'Aucun séjour.' }),
    lastYear: monthList({
      ...common,
      month: lastYear,
      label: `L'an dernier · ${monthLabel(lastYear)}`,
      emptyText: coverageMonth && lastYear < coverageMonth ? `Aucune donnée avant ${monthLabel(coverageMonth)}.` : 'Aucun séjour.',
    }),
  };
}

module.exports = {
  revenueOfNights, spreadOverNights, METRICS, isOnBooks, onBooksOver, paceStartOf, pickupOver, buildPace, buildMonthStays, addDays,
};
