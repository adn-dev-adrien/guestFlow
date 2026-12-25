// « Plateformes par mois » (specs/accounting/platform-monthly-nights-and-revenue.md §3). Pure: stays in, the page's
// whole payload out. Money is summed in cents and only converted to euros at the edge; every share,
// change, rank and chart series leaves here ready to render.
//
// A stay is `{ id, propertyId, startDate, endDate, channel: { key, label }, net, commission, createdDay }`:
// `net` the « total de séjour » without the tourist tax it holds (rule 5), `commission` the dashboard's.
// A stay is also counted once, in the month of its arrival (`stays`), with its whole `net` (`arrivalNet`), for the
// « Séjours » and « Panier moyen » measures (specs/accounting/finance-channels-and-stays.md rule 13).

const { nightsOf } = require('./financeOccupancy');
const yoy = require('./yearOverYear');
const { comparisonWindow } = require('./financeComparison');
const { percentShares } = require('../../reservations/utils/stayProfile');
const { exerciseMonths } = require('./exerciseOverview');
const { toCents, fromCentsStrict: euros } = require('../../../shared/money');
const { KNOWN_PLATFORM_COLORS } = require('../../../shared/platformColors');

const FALLBACK_COLORS = ['#0E7C86', '#7A5C99', '#B5651D', '#4A6FA5', '#8C8C3A', '#B0487A'];
const round1 = (n) => Math.round(n * 10) / 10;
const NO_LAST_YEAR = "pas d'an dernier";
const NO_COMPARABLE_MONTH = 'pas de mois comparable';
const AMOUNTS = ['net', 'gross', 'commission'];
// Rule 4 spreads these two in cents; the gross of a month part is their sum, so it never drifts by a cent.
const SPREAD = ['net', 'commission'];
const capitalised = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const zero = () => ({ nights: 0, net: 0, gross: 0, commission: 0, stays: 0, arrivalNet: 0 });
function addTo(target, cell) {
  target.nights += cell.nights;
  target.stays += cell.stays || 0;
  target.arrivalNet += cell.arrivalNet || 0;
  AMOUNTS.forEach((k) => { target[k] += cell[k]; });
  return target;
}
const sumCells = (cells) => cells.reduce((acc, c) => addTo(acc, c), zero());

/**
 * Rule 4 — a stay's nights and cents per calendar month of the nights. Each month receives
 * `amount × nightsInMonth ÷ nights`; the month holding the most nights (the earlier on a tie) takes the
 * rounding remainder, so the months add up to the stay exactly. A stay of 0 night gives everything to
 * its arrival month. `seen` (optional Set) keeps a night slept twice in a logement — an iCal duplicate —
 * from being counted twice in `nights`, as the occupancy chart does; the amount still follows the stay's
 * own nights.
 */
function spreadStay(stay, seen = null) {
  const start = String(stay.startDate).slice(0, 10);
  const end = String(stay.endDate).slice(0, 10);
  const net = toCents(stay.net);
  const commission = toCents(stay.commission);
  const totals = { net, commission };
  const weights = new Map();
  const counted = new Map();
  for (const night of nightsOf(start, end)) {
    const month = night.slice(0, 7);
    weights.set(month, (weights.get(month) || 0) + 1);
    const key = `${stay.propertyId}|${night}`;
    if (!seen || !seen.has(key)) {
      counted.set(month, (counted.get(month) || 0) + 1);
      if (seen) seen.add(key);
    }
  }
  const nights = Array.from(weights.values()).reduce((n, v) => n + v, 0);
  const arrival = { month: start.slice(0, 7), stays: 1, arrivalNet: net };
  if (nights === 0) return [{ ...arrival, nights: 0, ...totals, gross: net + commission }];
  let main = null;
  weights.forEach((count, month) => { if (main == null || count > weights.get(main)) main = month; });
  const out = [];
  const rest = { ...totals };
  const atArrival = (month) => (month === arrival.month ? { stays: 1, arrivalNet: net } : { stays: 0, arrivalNet: 0 });
  weights.forEach((count, month) => {
    if (month === main) return;
    const part = { month, nights: counted.get(month) || 0, ...atArrival(month) };
    SPREAD.forEach((k) => { part[k] = Math.round((totals[k] * count) / nights); rest[k] -= part[k]; });
    part.gross = part.net + part.commission;
    out.push(part);
  });
  out.push({ month: main, nights: counted.get(main) || 0, ...atArrival(main), ...rest, gross: rest.net + rest.commission });
  return out;
}

/** Months → channel key → cell (cents), over the given stays. */
function buildLedger(stays) {
  const ledger = new Map();
  const seen = new Set();
  [...stays].sort((a, b) => Number(a.id) - Number(b.id)).forEach((stay) => {
    spreadStay(stay, seen).forEach((part) => {
      if (!ledger.has(part.month)) ledger.set(part.month, new Map());
      const byChannel = ledger.get(part.month);
      if (!byChannel.has(stay.channel.key)) byChannel.set(stay.channel.key, zero());
      addTo(byChannel.get(stay.channel.key), part);
    });
  });
  return ledger;
}

const cellOf = (ledger, month, key) => (ledger && ledger.get(month) && ledger.get(month).get(key)) || zero();
const monthTotal = (ledger, month, keys) => sumCells(keys.map((k) => cellOf(ledger, month, k)));
const channelKeysOf = (ledger) => {
  const keys = new Set();
  ledger.forEach((byChannel) => byChannel.forEach((_, k) => keys.add(k)));
  return keys;
};

const trendOf = (change) => {
  if (change == null) return null;
  if (change > 0) return 'up';
  return change < 0 ? 'down' : 'stable';
};
/** Rule 11 — `{ previous, change, trend }` of one figure; the change is null without a positive previous. */
function figure(current, previous) {
  const change = yoy.change(current, previous);
  return { previous, change, trend: trendOf(change) };
}

const rateOf = (c) => (c.gross > 0 ? round1((c.commission / c.gross) * 100) : null);
const sharesOf = (cell, total) => ({
  nights: total.nights > 0 ? round1((cell.nights / total.nights) * 100) : null,
  net: total.net > 0 ? round1((cell.net / total.net) * 100) : null,
  stays: total.stays > 0 ? round1((cell.stays / total.stays) * 100) : null,
});
// Rule 13 — the average basket, in euros: the stays' whole amount at arrival ÷ their number; none without a stay.
const basketOf = (c) => (c.stays > 0 ? Math.round(c.arrivalNet / c.stays) / 100 : null);
const points = (a, b) => (a == null || b == null ? null : round1(a - b));

function present(c) {
  return {
    nights: c.nights,
    net: euros(c.net),
    gross: euros(c.gross),
    commission: euros(c.commission),
    commissionRate: rateOf(c),
    netPerNight: c.nights > 0 ? Math.round(c.net / c.nights) / 100 : null,
    stays: c.stays,
    basket: basketOf(c),
  };
}

/** The basket's change: null when either side has no stay. */
function basketFigure(cur, prev) {
  const [current, previous] = [basketOf(cur), basketOf(prev)];
  const change = current == null || previous == null ? null : yoy.change(current, previous);
  return { previous, change, trend: trendOf(change) };
}

/** Rule 11 — the changes of a cell against its previous reading. */
function compare(cur, prev, curShare, prevShare) {
  return {
    nights: figure(cur.nights, prev.nights),
    net: { ...figure(cur.net, prev.net), previous: euros(prev.net) },
    stays: figure(cur.stays, prev.stays),
    basket: basketFigure(cur, prev),
    points: {
      shareNights: points(curShare && curShare.nights, prevShare && prevShare.nights),
      shareNet: points(curShare && curShare.net, prevShare && prevShare.net),
      shareStays: points(curShare && curShare.stays, prevShare && prevShare.stays),
      commissionRate: points(rateOf(cur), rateOf(prev)),
    },
  };
}

const slugOf = (key, label) => String(key === 'direct' ? 'direct' : label)
  .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const basketRank = (c) => (c.stays > 0 ? c.arrivalNet / c.stays : -Infinity);
const byMeasure = {
  net: (a, b) => (b.cell.net - a.cell.net) || (b.cell.nights - a.cell.nights),
  nights: (a, b) => (b.cell.nights - a.cell.nights) || (b.cell.net - a.cell.net),
  stays: (a, b) => (b.cell.stays - a.cell.stays) || (b.cell.net - a.cell.net),
  basket: (a, b) => {
    const [x, y] = [basketRank(a.cell), basketRank(b.cell)];
    return x === y ? 0 : (y > x ? 1 : -1);
  },
};
function rankChannels(entries, measure) {
  return [...entries].sort((a, b) => byMeasure[measure](a, b) || a.label.localeCompare(b.label, 'fr'));
}

/**
 * @param {object} p
 * @param {object} p.exercise   `{ key, label, from, to, isCurrent }`
 * @param {object} p.previousExercise  `{ key, label }`
 * @param {Array}  p.history    exercises newest first, the selected one first, down to the earliest holding a
 *                              stay: `{ key, label, from, to, isCurrent, previousLabel }`
 * @param {Array}  p.options    the selector's exercises `{ key, label, isCurrent }`
 * @param {Array}  p.stays      every stay of the scope with a night in the history
 * @param {string|null} p.coverage  month of the scope's earliest stay
 * @param {string} p.today
 * @param {number} p.shown      how many exercises of `history` the ranking carries
 */
// specs/accounting/finance-channels-and-stays.md rule 2 — a share that does not exist on either side (no value on the span)
// has no change, never a change against 0.
function shareChangeOf(curShares, prevShares, key, share) {
  if (!curShares || !prevShares || share == null) return null;
  const cur = curShares.get(key);
  const prev = prevShares.get(key);
  if (cur == null || prev == null) return null;
  return cur - prev;
}

function buildPlatformMonthly({ exercise, previousExercise, history, options, stays, coverage, today, shown, notice }) {
  const ledger = buildLedger(stays);
  const months = exerciseMonths(exercise.from, exercise.to);
  const previousMonths = exerciseMonths(yoy.shiftYear(exercise.from, -1), yoy.shiftYear(exercise.to, -1));

  // Rules 9-10 — last year is its final value on every month that has a comparable twin
  // (specs/accounting/finance-last-year-whole-exercise.md rule 1).
  const comparableMonth = (ym) => yoy.isComparableMonth(ym, coverage);
  // specs/accounting/finance-channels-and-stays.md rule 1 — every change reads the months up to and including the current
  // one; a month to come keeps last year's value and carries no change.
  const spanOf = (ex) => {
    const status = comparisonWindow({ window: { from: ex.from, to: ex.to }, coverage, today, trackingStart: null }).status;
    const inSpan = (ym) => status.comparable && ym >= status.current.from.slice(0, 7) && ym <= status.current.to.slice(0, 7);
    return { status, inSpan };
  };
  const selectedSpan = spanOf(exercise);
  const compared = selectedSpan.inSpan;

  // Rule 6 — a channel has a row when it sold a night in the exercise or the one before.
  const touched = (cell) => cell.nights > 0 || cell.net !== 0 || cell.stays > 0;
  const exTotals = (ex) => {
    const out = new Map();
    channelKeysOf(ledger).forEach((k) => out.set(k, sumCells(exerciseMonths(ex.from, ex.to).map((m) => cellOf(ledger, m.month, k)))));
    return out;
  };
  const totalsByExercise = new Map(history.map((ex) => [ex.key, exTotals(ex)]));
  const previousTotals = exTotals({ from: yoy.shiftYear(exercise.from, -1), to: yoy.shiftYear(exercise.to, -1) });
  const labels = new Map(stays.map((s) => [s.channel.key, s.channel.label]));
  const selectedTotals = totalsByExercise.get(exercise.key) || exTotals(exercise);
  const monthlyKeys = rankChannels(
    Array.from(labels.keys())
      .filter((k) => touched(selectedTotals.get(k) || zero()) || touched(previousTotals.get(k) || zero()))
      .map((k) => ({ key: k, label: labels.get(k), cell: selectedTotals.get(k) || zero() })),
    'net',
  );

  // Colours are decided once, over every channel the page shows, so a channel keeps its colour everywhere.
  const shownHistory = history.slice(0, shown);
  const seriesKeys = (() => {
    const selectedRank = rankChannels(
      Array.from(labels.keys()).map((k) => ({ key: k, label: labels.get(k), cell: selectedTotals.get(k) || zero() })),
      'net',
    ).map((e) => e.key);
    const wanted = new Set(monthlyKeys.map((e) => e.key));
    shownHistory.forEach((ex) => totalsByExercise.get(ex.key).forEach((cell, k) => { if (touched(cell)) wanted.add(k); }));
    return selectedRank.filter((k) => wanted.has(k));
  })();
  const colors = new Map();
  let fallbackIndex = 0;
  seriesKeys.forEach((k) => {
    const known = KNOWN_PLATFORM_COLORS[slugOf(k, labels.get(k))];
    if (known) colors.set(k, known);
    else {
      colors.set(k, FALLBACK_COLORS[fallbackIndex % FALLBACK_COLORS.length]);
      fallbackIndex += 1;
    }
  });
  const channelOut = (k) => ({ key: k, label: labels.get(k), color: colors.get(k) });
  const channelKeys = monthlyKeys.map((e) => e.key);

  // Rules 3-5, 7-12 — one entry per month of the exercise.
  const monthRows = months.map((m, i) => {
    const isComparable = comparableMonth(m.month);
    const counted = compared(m.month);
    const prevMonth = previousMonths[i].month;
    const total = monthTotal(ledger, m.month, channelKeys);
    const prevTotal = isComparable ? monthTotal(ledger, prevMonth, channelKeys) : null;
    const cells = {};
    channelKeys.forEach((k) => {
      const cur = cellOf(ledger, m.month, k);
      const curShare = sharesOf(cur, total);
      let previous = null;
      let change = null;
      if (isComparable) {
        const prev = cellOf(ledger, prevMonth, k);
        const prevShare = sharesOf(prev, prevTotal);
        previous = { ...present(prev), share: prevShare };
        if (counted) change = compare(cur, prev, curShare, prevShare);
      }
      cells[k] = { ...present(cur), share: curShare, previous, change };
    });
    return {
      month: m.month,
      label: capitalised(m.label),
      short: m.short,
      previousLabel: previousMonths[i].label,
      comparable: isComparable,
      over: yoy.isMonthOver(m.month, today),
      current: m.month === String(today).slice(0, 7),
      cells,
      total: {
        ...present(total),
        previous: prevTotal ? present(prevTotal) : null,
        change: prevTotal && counted ? compare(total, prevTotal, null, null) : null,
      },
    };
  });

  // Rule 7 — the exercise's totals; their comparison reads the comparable months only, on both sides.
  const comparedTotals = (keys) => {
    const cur = zero();
    const prev = zero();
    let any = false;
    months.forEach((m, i) => {
      if (!compared(m.month)) return;
      any = true;
      addTo(cur, monthTotal(ledger, m.month, keys));
      addTo(prev, monthTotal(ledger, previousMonths[i].month, keys));
    });
    return any ? { cur, prev } : null;
  };
  const totalOf = (keys) => {
    const all = sumCells(months.map((m) => monthTotal(ledger, m.month, keys)));
    const pair = comparedTotals(keys);
    return {
      ...present(all),
      previous: pair ? present(pair.prev) : null,
      change: pair ? compare(pair.cur, pair.prev, null, null) : null,
    };
  };
  const totals = { all: totalOf(channelKeys) };
  channelKeys.forEach((k) => { totals[k] = totalOf([k]); });

  // Rules 16 and 16b — the ranking, by exercise.
  const earliestKey = history.length ? history[history.length - 1].key : exercise.key;
  const MEASURES = ['nights', 'net', 'stays', 'basket'];
  const valueOf = (measure, cell) => ({ nights: cell.nights, net: cell.net, stays: cell.stays, basket: null })[measure];
  // Rule 16 — a negative total (a refund) has no share; the others still add up to 100. An average has no share.
  const sharesByKey = (entries, measure) => {
    if (measure === 'basket') return new Map();
    const sharing = entries.filter((e) => valueOf(measure, e.cell) >= 0);
    const shares = percentShares(sharing.map((e) => valueOf(measure, e.cell)));
    return new Map(sharing.map((e, i) => [e.key, shares[i]]));
  };
  const sharesOfExercise = (ex, measure) => {
    const totalsOfEx = totalsByExercise.get(ex.key);
    if (!totalsOfEx) return null;
    const entries = rankChannels(
      Array.from(totalsOfEx.entries()).filter(([, cell]) => touched(cell)).map(([k, cell]) => ({ key: k, label: labels.get(k), cell })),
      measure,
    );
    const shares = sharesByKey(entries, measure);
    return entries.map((e) => ({ ...e, share: shares.has(e.key) ? shares.get(e.key) : null }));
  };
  // The compared months of an exercise, this year and a year back, per channel (the ranking's change and share points).
  const spanTotals = (ex) => {
    const { inSpan } = spanOf(ex);
    const inMonths = exerciseMonths(ex.from, ex.to).filter((m) => inSpan(m.month));
    if (!inMonths.length) return null;
    const side = (shift) => {
      const out = new Map();
      channelKeysOf(ledger).forEach((k) => out.set(k, sumCells(inMonths.map((m) => cellOf(ledger, shift ? yoy.shiftMonth(m.month, -1) : m.month, k)))));
      return out;
    };
    return { cur: side(false), prev: side(true) };
  };
  const exerciseChange = (span) => {
    if (!span) return null;
    const cur = sumCells(Array.from(span.cur.values()));
    const prev = sumCells(Array.from(span.prev.values()));
    return {
      nights: yoy.change(cur.nights, prev.nights),
      net: yoy.change(cur.net, prev.net),
      stays: yoy.change(cur.stays, prev.stays),
      basket: basketFigure(cur, prev).change,
    };
  };
  const rankingGroups = shownHistory.map((ex) => {
    const span = spanTotals(ex);
    const rows = {};
    MEASURES.forEach((measure) => {
      const own = sharesOfExercise(ex, measure) || [];
      const shareOver = (side) => {
        const entries = Array.from(side.entries()).map(([k, cell]) => ({ key: k, label: labels.get(k), cell }));
        return sharesByKey(entries, measure);
      };
      const curShares = span ? shareOver(span.cur) : null;
      const prevShares = span ? shareOver(span.prev) : null;
      rows[measure] = own.map((e, i) => ({
        key: e.key,
        label: e.label,
        color: colors.get(e.key),
        rank: i + 1,
        nights: e.cell.nights,
        net: euros(e.cell.net),
        stays: e.cell.stays,
        basket: basketOf(e.cell),
        share: e.share,
        shareChange: shareChangeOf(curShares, prevShares, e.key, e.share),
      }));
    });
    const all = sumCells(Array.from(totalsByExercise.get(ex.key).values()));
    return {
      key: ex.key,
      label: ex.label,
      current: Boolean(ex.isCurrent),
      ahead: exerciseMonths(ex.from, ex.to).some((m) => !yoy.isMonthOver(m.month, today)),
      previousLabel: ex.previousLabel,
      total: { nights: all.nights, net: euros(all.net), stays: all.stays, basket: basketOf(all) },
      change: exerciseChange(span),
      changeNote: ex.key > earliestKey ? NO_COMPARABLE_MONTH : NO_LAST_YEAR,
      rows,
    };
  });
  const yearView = [...shownHistory].reverse().map((ex) => {
    const totalsOfEx = totalsByExercise.get(ex.key);
    const pending = {};
    exerciseMonths(ex.from, ex.to).filter((m) => !yoy.isMonthOver(m.month, today)).forEach((m) => {
      seriesKeys.forEach((k) => { pending[k] = addTo(pending[k] || zero(), cellOf(ledger, m.month, k)); });
    });
    const segments = {};
    seriesKeys.forEach((k) => {
      const total = totalsOfEx.get(k) || zero();
      const wait = pending[k] || zero();
      segments[k] = {
        nights: { done: total.nights - wait.nights, pending: wait.nights },
        net: { done: euros(total.net - wait.net), pending: euros(wait.net) },
        stays: { done: total.stays - wait.stays, pending: wait.stays },
      };
    });
    return { key: ex.key, label: ex.label, current: Boolean(ex.isCurrent), segments };
  });

  // Rule 4 — the span's sentence when there is one; before the history starts, the coverage's; a window to come says so.
  const noticeOf = () => {
    if (selectedSpan.status.comparable || selectedSpan.status.reason === 'notStarted') return selectedSpan.status.notice;
    // No month comparable at all: the page's « Historique depuis… » (platform-monthly rule 12). Some months carry last year
    // but the span does not compare: the span's own reason (finance-channels-and-stays rule 4).
    return comparable ? selectedSpan.status.notice || null : notice;
  };
  const empty = !channelKeys.some((k) => selectedTotals.get(k) && selectedTotals.get(k).nights > 0);
  const comparable = monthRows.some((m) => m.comparable);
  return {
    exercise: { key: exercise.key, label: exercise.label, from: exercise.from, to: exercise.to, isCurrent: Boolean(exercise.isCurrent) },
    previousExercise,
    exercises: options,
    comparable,
    comparison: {
      comparable: selectedSpan.status.comparable,
      reason: selectedSpan.status.reason,
      span: selectedSpan.status.span,
      notice: noticeOf(),
    },
    empty,
    channels: channelKeys.map(channelOut),
    months: monthRows,
    totals,
    ranking: {
      series: seriesKeys.map(channelOut),
      exercises: rankingGroups,
      yearView,
    },
  };
}

module.exports = { spreadStay, buildLedger, buildPlatformMonthly };
