// Finance dashboard model (specs/accounting/finance-dashboard-redesign.md). It COMPOSES financeModel — getSummary,
// getOperational, getProjection — and never re-derives a stay's revenue, collected amount or
// remaining-to-pay: those rules stay where they are tested. What it adds is the shaping of the page
// (one window, a logement filter, hero, tiles, charts, detail tables), occupancy and the comparison
// with last year. Every figure leaves here ready to render.

const calendarPort = require('../ports/calendar');
const db = require('../../../database');
const financeModel = require('./financeModel');
const pendingChequesModel = require('./pendingChequesModel');
const insuranceCommissionsModel = require('./insuranceCommissionsModel');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { scopeSql: refundScopeSql, indemnityOfRefundSql } = require('../../pricing/utils/pricing/refunds/register');
const fiscalYearUtil = require('../utils/fiscalYear');
const { resolveWindow, monthLabel } = require('../../pricing/utils/financeWindow');
const occupancy = require('../utils/financeOccupancy');
const yoy = require('../utils/yearOverYear');
const { buildInsights } = require('../utils/financeInsights');
const { readRevenueGoals } = require('../../settings/utils/revenueGoals');
const { exerciseMonths } = require('../utils/exerciseOverview');
const { labelRevenueMonths } = require('../utils/financeChartLabels');
const { nightRevenueMonths } = require('../utils/nightRevenueMonths');
const { curveAxis, dayOffset } = require('../utils/financeCurveAxis');
const { bookingChannelOf } = require('../../../shared/attributionChannel');
const { isDirectChannel } = require('../../catalogue/utils/platformNameFormat');
const { round2 } = require('../../pricing/utils/paymentStatus');
const { installmentLabel } = require('../../pricing/utils/installmentPlan');
const { parseNotes } = require('../../pricing/utils/midStayExtras');
const { parseGroup } = require('../../pricing/utils/arrivalPaymentGroup');
const { arrivalPaymentAdjustment, platformPenalty, remainingToPay, soldeCommissionOnBooks } = require('../../pricing/utils/reservationSettlement');
const { paceStartOf, revenueOfNights } = require('../utils/bookingPace');
const { withoutTouristTax } = require('../../reservations/utils/stayProfile');
const { comparisonWindow, compare } = require('../utils/financeComparison');
const { settlementFigures } = require('../../pricing/utils/paymentTenders');
const { expectedPayments } = require('../../payments/utils/expectedPayments');
const { buildCashProjection, dateLabel } = require('../utils/cashProjection');
const incomingPaymentsModel = require('../../payments/models/incomingPaymentsModel');
const pluginFinanceActivity = require('../../settings/ports/pluginHost').financeActivity;
const { entriesOf, totalsOf, htCollectionOf, monthsOf, cumulativeAt, rowsOf } = require('../utils/financeActivityFigures');
const { internalCashMovements } = require('../utils/internalCash');
const prepaidSources = require('../utils/prepaidSources');

const H = financeModel.helpers;

// The settings' own wording for an exercise that does not exist, with the data checks' code (D-HC16).
const UNKNOWN_EXERCISE = require('../../settings/utils/revenueGoals').MESSAGES.badExercise;
const { PROPERTY_ORDER_SQL } = require('../../catalogue/utils/propertyOrder');

/**
 * Rule 57 (V5-11) — the selector's options always hold the exercise the page serves, so the select never
 * shows a blank for an exercise the server accepted (an exercise before the first one with data).
 */
function withServedExercise(fiscalYears, exercise) {
  const list = [...(fiscalYears || [])];
  if (!list.some((f) => f.key === exercise.key)) {
    list.push({ key: exercise.key, label: exercise.label, from: exercise.from, to: exercise.to, isCurrent: Boolean(exercise.isCurrent) });
  }
  return list.sort((a, b) => b.key - a.key);
}

const DETAIL_TILES = new Set(['collected', 'toCollect', 'late', 'stays', 'properties', 'channels', 'incoming', 'internalCash', 'units', 'insurance']);
// specs/accounting/finance-internal-cash-and-plugin-activity.md rule 10 — the `logement` value that names a plugin's activity card.
const ACTIVITY_PREFIX = 'activity:';
const CUMULATIVE_DAILY_UP_TO = 62;
// specs/accounting/finance-revpar-year-over-year.md rules 8 and 13 — the figures compared with last year, their
// unit, and the source each one reads: the stays' amounts or the money collected, never both.
const COMPARED = [
  ['revenue', 'percent', 'stays'], ['collected', 'percent', 'stays'], ['stays', 'percent', 'stays'],
  ['nights', 'percent', 'stays'], ['occupancy', 'points', 'stays'], ['revenuePerNight', 'percent', 'stays'],
  ['revPar', 'percent', 'stays'], ['internalCash', 'percent', 'stays'],
];

/**
 * Rule 43 — « meilleur mois » only among the months already over. While none of them carries revenue,
 * the month leading the bookings is named instead, as such (`kind: 'leading'`), never as a best month.
 * `kind`: 'exercise' (every month over), 'over' (some months still to come), 'leading'.
 */
function bestMonthOf(months, today) {
  const top = (list) => list.reduce((b, m) => (m.past + m.upcoming > (b ? b.past + b.upcoming : -Infinity) ? m : b), null);
  const over = months.filter((m) => yoy.isMonthOver(m.month, today));
  const bestOver = top(over);
  if (bestOver && bestOver.past + bestOver.upcoming > 0) {
    return { month: bestOver.month, revenue: round2(bestOver.past + bestOver.upcoming), previous: bestOver.previous, kind: over.length === months.length ? 'exercise' : 'over' };
  }
  const leader = top(months.filter((m) => !yoy.isMonthOver(m.month, today)));
  if (!leader || leader.past + leader.upcoming <= 0) return null;
  return { month: leader.month, revenue: round2(leader.past + leader.upcoming), previous: null, kind: 'leading', timing: leader.month === today.slice(0, 7) ? 'current' : 'upcoming' };
}

const capitalised = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const ratio = (a, b) => (b > 0 ? Math.round((a / b) * 10000) / 10000 : null);
const addDays = occupancy.addDays;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const lastDay = (ym) => `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;

// A platform stay pays a commission on the buckets it collected off the caisse interne — the same
// buckets totalSejour nets it from, a split solde's commission counting pro rata (soldeCommissionOnBooks).
const commissionOf = (r) => (r.depositPaidCash ? 0 : Number(r.acompteCommissionAmount || 0))
  + (r.balancePaidCash ? 0 : soldeCommissionOnBooks(r));
const isPlatformStay = (r) => r.requestOrigin !== 'public' && !isDirectChannel(r.platform);

function createDashboardModel(database, finance) {
  // One colour slot per logement, by id rank, so a logement keeps its colour on every chart and when the operator
  // reorders the list (specs/settings/property-display-order.md); the colour itself is a theme token (rule 45).
  const properties = () => {
    const rows = database.prepare(`SELECT id, name FROM read_properties ${PROPERTY_ORDER_SQL}`).all();
    const colorOf = new Map(rows.map((p) => p.id).sort((a, b) => a - b).map((id, i) => [id, i]));
    return rows.map((p) => ({ id: p.id, name: p.name, colorIndex: colorOf.get(p.id) }));
  };

  // The delay a platform takes to pay out, read once per channel (specs/platforms/platform-payout-due-date.md).
  const payoutDaysReader = () => {
    const cache = new Map();
    return (platform) => {
      const key = String(platform || '').toLowerCase();
      if (!cache.has(key)) {
        try {
          cache.set(key, calendarPort.getPayoutDueDaysIn(database, platform));
        } catch { cache.set(key, undefined); }
      }
      return cache.get(key);
    };
  };

  // specs/planning/mobile-dashboard-exercise-cash.md rules 14-16 — the money still to come on these stays, one line
  // per payment, in the order it will arrive. Σ amount = Σ remainingToPay of the stays, to the cent.
  function expectedOf(reservations, today) {
    const planned = reservations.filter((r) => round2(r.installmentsUnpaidAmount) > 0 && r.kind !== 'cancelled').map((r) => r.id);
    const unpaid = new Map();
    if (planned.length) {
      const rows = database.prepare(`SELECT i.reservationId, i.number, i.dueDate, i.amountCents, i.paid,
                                            (SELECT COUNT(*) FROM read_reservation_installments a WHERE a.reservationId = i.reservationId) AS count
                                       FROM read_reservation_installments i
                                      WHERE i.reservationId IN (${planned.map(() => '?').join(',')}) ORDER BY i.reservationId, i.number`).all(...planned);
      for (const i of rows.filter((x) => !x.paid)) unpaid.set(i.reservationId, [...(unpaid.get(i.reservationId) || []), i]);
    }
    const payoutDays = payoutDaysReader();
    const cheques = pendingChequesModel.byStay(database);
    const out = [];
    for (const r of reservations) {
      const clientName = `${r.firstName || ''} ${r.lastName || ''}`.trim();
      for (const p of expectedPayments(r, { today, installments: unpaid.get(r.id) || [], payoutDueDays: isPlatformStay(r) ? payoutDays(r.platform) : undefined })) {
        out.push({
          reservationId: r.id, date: p.date, dateLabel: dateLabel(p.date), kind: p.kind, label: p.label,
          clientName, propertyName: r.propertyName, platform: r.platform, amount: p.amount, late: p.late, dueNow: p.dueNow,
        });
      }
      // cheque-planned-bank-date rule 24 — a cheque not cashed yet is expected on its planned date, late a week after it (rule 13).
      // The rows share the stay's own figure (`pendingChequeAmount`), which the tile adds: they can never say two things.
      let awaited = Math.round(Number(r.pendingChequeAmount || 0) * 100);
      for (const c of (cheques.get(r.id) || []).filter((x) => !x.creditDay)) {
        const cents = Math.min(c.amountCents, awaited);
        if (!cents) continue;
        awaited -= cents;
        const late = addDaysToIsoDate(c.plannedBankDate, 7) < today;
        out.push({
          reservationId: r.id, date: c.plannedBankDate, dateLabel: dateLabel(c.plannedBankDate), kind: 'cheque', label: 'Chèque',
          clientName, propertyName: r.propertyName, platform: r.platform, amount: round2(cents / 100), late, dueNow: !late && c.plannedBankDate <= today,
        });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.reservationId - b.reservationId);
  }

  const closures = () => require('../ports/calendar').listClosures(database);

  const readGoals = () => {
    try { return readRevenueGoals((database.prepare('SELECT revenueGoals FROM read_app_settings WHERE id = 1').get() || {}).revenueGoals); }
    catch { return {}; }
  };

  // Rule 17 — the coverage starts with the earliest reservation of the scope.
  const coverage = (propertyId) => {
    const row = propertyId
      ? database.prepare("SELECT MIN(startDate) AS d FROM read_reservations WHERE kind = 'reservation' AND propertyId = ?").get(propertyId)
      : database.prepare("SELECT MIN(startDate) AS d FROM read_reservations WHERE kind = 'reservation'").get();
    return yoy.coverageMonth(row && row.d);
  };

  // Per logement, the first day it has data (rule 24): the first day of the month of its earliest stay.
  const coverageStarts = () => {
    const rows = database.prepare("SELECT propertyId, MIN(startDate) AS d FROM read_reservations WHERE kind = 'reservation' GROUP BY propertyId").all();
    const byId = new Map(rows.map((r) => [r.propertyId, r.d ? `${String(r.d).slice(0, 7)}-01` : null]));
    return (p) => byId.get(p.id) || null;
  };

  const stayNights = (from, to, propertyId) => database.prepare(`
    SELECT propertyId, startDate, endDate, DATE(createdAt) AS createdDay FROM read_reservations
    WHERE kind = 'reservation' AND endDate > ? AND startDate <= ?${propertyId ? ' AND propertyId = ?' : ''}
  `).all(...[from, to, ...(propertyId ? [propertyId] : [])]);

  // Window, exercise and logement of a request (rules 1-4). Invalid input → 400 with the page's message.
  function context(params = {}) {
    // Rule 57 (D-HC16) — a repeated (or nested) `fiscalYear` names no exercise: refused, never read as the
    // current one. A single unusable value keeps reading the current exercise (rule 24 of fiscal-year-and-nights-sold).
    if (params.fiscalYear != null && typeof params.fiscalYear !== 'string' && typeof params.fiscalYear !== 'number') {
      return { ok: false, status: 400, error: UNKNOWN_EXERCISE, code: 'UNKNOWN_EXERCISE' };
    }
    const today = H.todayIso();
    const endMonth = H.getFiscalYearEndMonth(database);
    const current = fiscalYearUtil.containing(endMonth, today);
    const exercise = fiscalYearUtil.resolve(endMonth, { key: params.fiscalYear, today });
    const resolved = resolveWindow({ exercise, kind: params.period || 'fy', month: params.month, from: params.from, to: params.to, today });
    if (!resolved.ok) return { ok: false, status: 400, error: resolved.error };
    const all = properties();
    let propertyId = null;
    let activityId = null;
    const isActivity = typeof params.propertyId === 'string' && params.propertyId.startsWith(ACTIVITY_PREFIX);
    if (isActivity) {
      // Rule 10 — accepted while a live plugin currently contributes that card.
      const known = pluginFinanceActivity.list({ from: resolved.window.from, to: resolved.window.to, today }).some((c) => c.id === params.propertyId);
      if (!known) return { ok: false, status: 400, error: 'Logement inconnu.' };
      activityId = params.propertyId;
    } else if (params.propertyId != null && params.propertyId !== '') {
      propertyId = Number(params.propertyId);
      if (!all.some((p) => p.id === propertyId)) return { ok: false, status: 400, error: 'Logement inconnu.' };
    }
    const win = { ...resolved.window, asOf: resolved.window.to < today ? resolved.window.to : today };
    return {
      ok: true, today, propertyId, activityId, allProperties: all,
      scopeProperties: propertyId ? all.filter((p) => p.id === propertyId) : all,
      exercise: { ...exercise, isCurrent: exercise.key === current.key, previousLabel: fiscalYearUtil.boundsForEndYear(endMonth, exercise.key - 1).label },
      window: win,
    };
  }

  // Rule 33 — the tracking start: the day booking dates are trusted from, the booking pace's own
  // rule (the earliest creation day is the initial import), on the same stays.
  const trackingStart = (propertyId, paceStays = null) => paceStartOf(paceStays
    ? paceStays.filter((s) => !propertyId || Number(s.propertyId) === Number(propertyId))
    : finance.getPaceStays({ propertyId }));

  // Rules 17-20 — the comparable part of a window and its twin a year earlier: the one reading of
  // « comparable with last year », shared with the accounting synthesis (specs/accounting/accounting-synthesis.md rule 9).
  // The dashboard reads last year at its final figure (specs/accounting/finance-last-year-whole-exercise.md rule 1);
  // the synthesis still reads `snapshotKnown` / `knownN1`. The range and its status come from one place
  // (specs/accounting/finance-revpar-year-over-year.md rules 4-7).
  // `asItStood` is the synthesis's opt-in (finance-last-year-whole-exercise rule 8): last year as it stood, months-over clamp included.
  function lastYearRange({ window: win, today, propertyId = null, paceStays = null, asItStood = false }) {
    const cover = coverage(propertyId);
    const { range, wholeRange, snapshotKnown, knownAt, status } = comparisonWindow({
      window: win, coverage: cover, today, trackingStart: asItStood ? trackingStart(propertyId, paceStays) : null, asItStood,
    });
    return { cover, range, wholeRange, snapshotKnown, knownN1: knownAt, status };
  }

  // Each point after today carries `toCome`: this year's booked stays still to come, i.e. its `upcoming` minus
  // the curve's figure on `asOf` (null up to today).
  function withToCome(points, asOf) {
    const atAsOf = points.find((p) => p.day === asOf && p.current != null);
    const base = atAsOf ? atAsOf.current : 0;
    return points.map((p) => ({ ...p, toCome: p.upcoming == null ? null : round2(p.upcoming - base) }));
  }

  // The figures every part of the page shares — computed once per request.
  function figures(ctx) {
    const { window: win, exercise, propertyId, today } = ctx;
    const summary = finance.getSummary({ from: win.from, to: win.to, fiscalYear: exercise.key, propertyId });
    // One read of the stays with their nights' amounts: the tracking start (rule 33) and the revenue of the
    // nights (rule 53) both come from it.
    const paceStays = finance.getPaceStays({ withTax: true });
    const { cover, range, wholeRange, status } = lastYearRange({ window: win, today, propertyId, paceStays });
    // The comparison figures read the months up to the current one (specs/accounting/finance-channels-and-stays.md
    // rule 1); the curve keeps last year whole (`chart`, finance-last-year-whole-exercise rules 1-5).
    const read = (r) => finance.getSummary({ from: r.from, to: r.to, fiscalYear: exercise.key, propertyId });
    let comparable = null;
    let prevRead = null;
    if (range) {
      const isWhole = range.current.from === win.from && range.current.to === win.to;
      prevRead = read(range.previous);
      comparable = { range, cur: isWhole ? summary : read(range.current), prev: prevRead };
    }
    let chart = null;
    if (wholeRange) {
      const samePrevious = range && wholeRange.previous.to === range.previous.to;
      chart = { range: wholeRange, prev: samePrevious ? prevRead : read(wholeRange.previous) };
    }
    return { summary, cover, comparable, chart, status, paceStays };
  }

  /**
   * Rule 53 (D-HC9) — the revenue of the NIGHTS of [from, to]: each live stay's « total de séjour » without
   * its tourist tax (stay profile's `withoutTouristTax`), spread evenly over its nights by the booking
   * pace's split (`revenueOfNights`), the share of the nights in the window; and the distinct nights of the
   * priced stays there (rule 35). Per logement and in total.
   */
  function nightsRevenue(paceStays, props, from, to) {
    const ids = new Set(props.map((p) => Number(p.id)));
    const priced = paceStays.filter((s) => !s.cancelledOn && ids.has(Number(s.propertyId))
      && Math.round(Number(s.totalSejour || 0) * 100) !== 0);
    const byProperty = new Map();
    let revenue = 0;
    let pricedNights = 0;
    for (const p of props) {
      const own = priced.filter((s) => Number(s.propertyId) === Number(p.id));
      const r = round2(own.reduce((n, s) => n + revenueOfNights(s, from, to, withoutTouristTax(s)), 0));
      const n = occupancy.nightKeys(own, from, to).size;
      byProperty.set(p.id, { revenue: r, pricedNights: n });
      revenue += r;
      pricedNights += n;
    }
    return { revenue: round2(revenue), pricedNights, byProperty };
  }

  const directRevenueOf = (breakdown) => round2((breakdown.site.subtotal.revenue || 0)
    + breakdown.others.filter((c) => c.group === 'direct').reduce((n, c) => n + c.revenue, 0));

  function averagePlatformRate(reservations) {
    let commission = 0;
    let gross = 0;
    for (const r of reservations) {
      const c = commissionOf(r);
      if (!isPlatformStay(r) || c <= 0) continue;
      commission += c;
      gross += Number(r.totalSejour || 0) + c + platformPenalty(r);
    }
    return gross > 0 ? Math.round((commission / gross) * 10000) / 10000 : null;
  }

  function getDashboard(params) {
    const ctx = context(params);
    if (!ctx.ok) return ctx;
    const { window: win, exercise, propertyId, today, allProperties, scopeProperties } = ctx;
    const { summary, cover, comparable, chart, status, paceStays } = figures(ctx);
    const operational = finance.getOperational({ propertyId });
    const everywhere = propertyId ? finance.getSummary({ from: win.from, to: win.to, fiscalYear: exercise.key }) : summary;
    const allClosures = closures();

    // Occupancy of the window (hero + strip) and per month of the exercise (chart).
    const prevExercise = { from: yoy.shiftYear(exercise.from, -1), to: yoy.shiftYear(exercise.to, -1) };
    // specs/accounting/finance-revpar-year-over-year.md rule 11 — the same read also covers the comparable range a
    // year back, which a custom window may start before last exercise.
    const earliestRead = [win.from, prevExercise.from, ...(chart ? [chart.range.previous.from] : [])].sort()[0];
    const stays = stayNights(earliestRead, win.to > exercise.to ? win.to : exercise.to, null);
    const startOf = coverageStarts();
    const windowOcc = occupancy.occupancyOver(allProperties, stays, allClosures, win.from, win.to, { startOf });
    const scopeOcc = propertyId ? windowOcc.byProperty.get(propertyId) : windowOcc;
    const months = exerciseMonths(exercise.from, exercise.to);

    // specs/accounting/finance-revpar-year-over-year.md rule 12 — the occupancy of a month for a set of logements,
    // this year and last year, on rules 23-24 of the dashboard; last year is final on every comparable month
    // (specs/accounting/finance-last-year-whole-exercise.md rule 1).
    const monthlyOccupancy = (props, own, monthCover) => months.map((m) => {
      const prevMonth = yoy.shiftMonth(m.month, -1);
      return {
        month: m.month, label: m.label, initial: m.initial,
        current: occupancy.occupancyOver(props, own, allClosures, `${m.month}-01`, lastDay(m.month), { startOf }).rate,
        previous: yoy.isComparableMonth(m.month, monthCover)
          ? occupancy.occupancyOver(props, own, allClosures, `${prevMonth}-01`, lastDay(prevMonth), { startOf }).rate
          : null,
      };
    });

    const occupancySeries = scopeProperties.map((p) => {
      const own = stays.filter((s) => s.propertyId === p.id);
      const pCover = coverage(p.id);
      return {
        propertyId: p.id, name: p.name, colorIndex: p.colorIndex,
        average: occupancy.occupancyOver([p], own, allClosures, exercise.from, exercise.to, { startOf }).rate,
        months: monthlyOccupancy([p], own, pCover),
      };
    });
    // Rule 12 — « Tous les logements » (or the selected one): the scope's nights over its open nights.
    const scopeIds = new Set(scopeProperties.map((p) => p.id));
    const occupancyAll = {
      average: occupancy.occupancyOver(scopeProperties, stays, allClosures, exercise.from, exercise.to, { startOf }).rate,
      months: monthlyOccupancy(scopeProperties, stays.filter((s) => scopeIds.has(s.propertyId)), cover),
    };

    // Revenue per month of the exercise, with last year's month beside it when comparable (rule 22).
    const anyComparable = months.some((m) => yoy.isComparableMonth(m.month, cover));
    const exerciseSummary = win.kind === 'fy' ? summary : finance.getSummary({ from: exercise.from, to: exercise.to, fiscalYear: exercise.key, propertyId });
    const prevMonths = anyComparable
      ? finance.getSummary({ from: prevExercise.from, to: prevExercise.to, fiscalYear: exercise.key - 1, propertyId }).exerciseMonths
      : [];
    const revenueMonths = labelRevenueMonths(exerciseSummary.exerciseMonths.map((m, i) => ({
      month: m.month, label: m.label, initial: m.initial, short: m.short,
      isCurrent: m.month === today.slice(0, 7),
      past: m.past, upcoming: m.upcoming, revenue: m.revenue, revenueHt: m.revenueHt, nights: m.nights, internalCash: m.internalCash,
      previous: yoy.isComparableMonth(m.month, cover) && prevMonths[i] ? prevMonths[i].revenue : null,
      previousLabel: monthLabel(yoy.shiftMonth(m.month, -1)),
      inWindow: m.month >= win.from.slice(0, 7) && m.month <= win.to.slice(0, 7),
    })));

    // Rules 1-10 of specs/accounting/finance-revenue-by-stay-night.md — the same months by the nights of the stays.
    const nightStays = ctx.activityId ? [] : paceStays.filter((s) => scopeIds.has(Number(s.propertyId)));
    const nightsNow = nightRevenueMonths(nightStays, months.map((m) => m.month), today, withoutTouristTax);
    const nightsPrev = anyComparable ? nightRevenueMonths(nightStays, months.map((m) => yoy.shiftMonth(m.month, -1)), today, withoutTouristTax) : null;
    const revenueMonthsByNight = labelRevenueMonths(months.map((m) => {
      const own = nightsNow.get(m.month);
      return {
        month: m.month, label: m.label, initial: m.initial, short: m.short,
        isCurrent: m.month === today.slice(0, 7),
        past: own.past, upcoming: own.upcoming, revenue: own.revenue, internalCash: 0,
        previous: nightsPrev && yoy.isComparableMonth(m.month, cover) ? nightsPrev.get(yoy.shiftMonth(m.month, -1)).revenue : null,
        previousLabel: monthLabel(yoy.shiftMonth(m.month, -1)),
        inWindow: m.month >= win.from.slice(0, 7) && m.month <= win.to.slice(0, 7),
      };
    }));

    // Cumulative curve (rule 9) — last year over the whole window from the first comparable day; this year's
    // `upcoming` goes on after today with the stays already booked (specs/accounting/finance-last-year-whole-exercise.md rules 4-5).
    const width = daysBetween(win.from, win.to);
    const daily = width <= CUMULATIVE_DAILY_UP_TO;
    const step = daily ? 1 : 7;
    const prevStays = chart ? chart.prev.reservations : null;
    const prevFrom = chart ? chart.range.previous.from : null;
    // Every 7 days on a wide window, plus a point on today itself so the « aujourd'hui » marker and the share still
    // to come read the real day (specs/accounting/finance-last-year-whole-exercise.md rule 4).
    const days = [];
    for (let offset = 0; ; offset += step) {
      days.push(offset >= width ? win.to : addDays(win.from, offset));
      if (offset >= width) break;
    }
    if (!daily && win.asOf > win.from && win.asOf < win.to && !days.includes(win.asOf)) {
      days.push(win.asOf);
      days.sort();
    }
    const cumulative = withToCome(days.map((d) => ({
      day: d,
      x: dayOffset(win.from, d),
      current: d <= win.asOf ? round2(summary.reservations.filter((r) => r.attributionDate <= d).reduce((n, r) => n + r.totalSejour, 0)) : null,
      upcoming: d > win.asOf ? round2(summary.reservations.filter((r) => r.attributionDate <= d).reduce((n, r) => n + r.totalSejour, 0)) : null,
      previous: prevStays && yoy.shiftYear(d, -1) >= prevFrom ? round2(prevStays.filter((r) => r.attributionDate <= yoy.shiftYear(d, -1)).reduce((n, r) => n + r.totalSejour, 0)) : null,
    })), win.asOf);

    const revenue = summary.revenueTotal;
    // Rule 35 — nights sold are distinct per logement; revenue per night only counts priced stays.
    const windowNights = occupancy.stayNights(summary.reservations);
    const direct = directRevenueOf(summary.revenueByChannel);
    const goals = readGoals();
    const goalAmount = win.kind === 'fy' && !propertyId ? goals[exercise.key] : null;
    const byId = new Map(everywhere.revenueByProperty.map((p) => [p.propertyId, p]));
    const commission = round2(summary.reservations.reduce((n, r) => n + commissionOf(r), 0));
    const bestMonth = bestMonthOf(revenueMonths, today);
    const scopeRevenue = propertyId ? byId.get(propertyId) : null;
    const leader = everywhere.revenueByProperty.find((p) => p.revenue > 0);
    // Rule 53 — revenue per night and RevPAR on the revenue of the window's nights.
    const allNights = nightsRevenue(paceStays, allProperties, win.from, win.to);
    const scopeNights = propertyId ? allNights.byProperty.get(propertyId) : allNights;
    const heroRevPar = occupancy.revPar(scopeNights.revenue, scopeOcc ? scopeOcc.sellable : 0);

    // specs/accounting/finance-revpar-year-over-year.md rules 8-11 — each headline figure against the comparable
    // part of the window a year back, read by the very functions that compute the figure itself.
    const figuresOver = (s, stayList, from, to) => {
      const n = occupancy.stayNights(s.reservations);
      const occ = occupancy.occupancyOver(scopeProperties, stayList, allClosures, from, to, { startOf });
      const nr = nightsRevenue(paceStays, scopeProperties, from, to);
      return {
        revenue: s.revenueTotal,
        stays: s.reservations.length,
        nights: n.nights,
        occupancy: occ.rate,
        revenuePerNight: occupancy.revenuePerNight(nr.revenue, nr.pricedNights),
        revPar: occupancy.revPar(nr.revenue, occ.sellable),
        internalCash: s.internalCashTotal,
      };
    };
    let cur = null;
    let prev = null;
    if (comparable) {
      const { range } = comparable;
      cur = figuresOver(comparable.cur, stays, range.current.from, range.current.to);
      prev = figuresOver(comparable.prev, stays, range.previous.from, range.previous.to);
    }
    // specs/accounting/finance-internal-cash-and-plugin-activity.md — the plugins' activity cards (rules 8-13) and the caisse interne (rules 1-7)
    // ride on the figures above. A plugin gives dated entries and the core adds them up here; the stays' own figures are never altered by them,
    // only the page's money figures (« Tout le domaine », rule 11) and the scope of a selected card (rule 12).
    const activityCache = new Map();
    const cardsOver = (from, to) => {
      const key = `${from}|${to}`;
      if (!activityCache.has(key)) activityCache.set(key, pluginFinanceActivity.list({ from, to, today }));
      return activityCache.get(key);
    };
    const activityId = ctx.activityId;
    const staysIn = !activityId;
    const keep = (n) => (staysIn ? n : 0);
    // Decision of 2026-12-07 (review): a stay partly paid by a plugin's prepaid instrument carries that share in its own
    // « total de séjour », and the instrument's card already counted it when it was sold. « Tout le domaine » therefore takes the share back
    // once, on the stay's attribution date — the logement's own figures keep it, as they always did.
    const staysByRange = new Map([[`${win.from}|${win.to}`, summary.reservations]]);
    if (comparable) {
      staysByRange.set(`${comparable.range.current.from}|${comparable.range.current.to}`, comparable.cur.reservations);
      staysByRange.set(`${comparable.range.previous.from}|${comparable.range.previous.to}`, comparable.prev.reservations);
    }
    const staysOver = (from, to) => {
      const key = `${from}|${to}`;
      if (!staysByRange.has(key)) staysByRange.set(key, finance.getSummary({ from, to, fiscalYear: Number(from.slice(0, 4)) }).reservations);
      return staysByRange.get(key);
    };
    let prepaidByStay = null;
    const prepaidOf = () => {
      if (!prepaidByStay) {
        prepaidByStay = new Map();
        database.prepare(`SELECT s.reservationId AS reservationId, t.source AS source, SUM(t.amountCents) AS cents, MAX(s.paidDate) AS paidDate
          FROM read_payment_tenders t JOIN read_payment_settlements s ON s.id = t.settlementId
          WHERE t.method = 'prepaid' GROUP BY s.reservationId, t.source`).all()
          .forEach((row) => {
            const own = prepaidByStay.get(row.reservationId) || [];
            own.push({ source: row.source, cents: Number(row.cents) || 0, paidDate: row.paidDate });
            prepaidByStay.set(row.reservationId, own);
          });
      }
      return prepaidByStay;
    };
    const prepaidAdjustment = (cards, from, to) => {
      const owners = new Set(cards.map((c) => c.pluginId));
      const owned = prepaidSources.liveSources().filter((src) => owners.has(src.pluginId));
      const sources = new Set(owned.map((src) => src.source));
      if (!sources.size) return null;
      const labelOf = new Map(owned.map((src) => [src.source, src.label]));
      const byStay = prepaidOf();
      const entries = [];
      for (const r of staysOver(from, to)) {
        const own = (byStay.get(r.id) || []).filter((t) => sources.has(t.source));
        const cents = own.reduce((n, t) => n + t.cents, 0);
        if (!cents) continue;
        const instrument = labelOf.get(own[0].source) || 'Prépayé';
        const amount = round2(cents / 100);
        const ttc = Number(r.totalSejour || 0);
        const ht = ttc ? round2((amount * Number(r.revenueHt || 0)) / ttc) : amount;
        entries.push({
          date: r.attributionDate, revenue: -amount, revenueHt: -ht, internalCash: 0, collected: -amount, toCollect: 0,
          // shortcut: one date per stay, the last prepaid payment; one entry per payment if a stay ever spends two instruments months apart.
          receivedOn: own.map((t) => t.paidDate).sort().pop(),
          ref: `/reservations/${r.id}`, label: r.reservationNumber ? `Séjour ${r.reservationNumber}` : 'Séjour', nature: `${instrument} sur le séjour, compté à sa vente`,
        });
      }
      return entries.length ? { id: 'adjustment:prepaid', pluginId: null, name: 'Prépayés utilisés sur des séjours', entries, measure: {}, hidden: true } : null;
    };
    const withDomainAdjustment = (cards, from, to) => {
      const adjustment = prepaidAdjustment(cards, from, to);
      return adjustment ? [...cards, adjustment] : cards;
    };
    const pick = (cards, from, to) => (propertyId ? [] : (activityId ? cards.filter((c) => c.id === activityId) : withDomainAdjustment(cards, from, to)));
    const windowCards = cardsOver(win.from, win.to);
    const scopedCards = pick(windowCards, win.from, win.to);
    const windowEntries = entriesOf(scopedCards, win);
    const plugin = totalsOf(windowEntries);
    const pluginOver = (range) => totalsOf(entriesOf(pick(cardsOver(range.from, range.to), range.from, range.to), range));
    if (comparable) {
      const add = (figs, more) => {
        figs.revenue = round2(keep(figs.revenue) + more.revenue);
        figs.internalCash = round2(keep(figs.internalCash) + more.internalCash);
      };
      add(cur, pluginOver(comparable.range.current));
      add(prev, pluginOver(comparable.range.previous));
    }
    const prevWhole = chart ? chart.range.previous : null;
    const prevEntries = chart ? entriesOf(pick(cardsOver(prevWhole.from, prevWhole.to), prevWhole.from, prevWhole.to), prevWhole) : null;
    // specs/planning/mobile-dashboard-exercise-cash.md rules 21-23 — the money received for the window's stays over the months last year has,
    // and last year's dated a year later: the one source of « Trésorerie de l'exercice » and of the « Encaissé » pill.
    const knownFrom = chart ? chart.range.current.from : null;
    const byToday = (p) => p.date <= today;
    const isOver = today >= exercise.to;
    const receipts = chart ? {
      current: receivedOf(staysIn ? summary.reservations.filter((r) => r.attributionDate >= knownFrom) : [], windowEntries.filter((e) => e.date >= knownFrom)),
      // An exercise over reads last year's final amount; dates running past it are still under way, and stop on today.
      previous: receivedOf(staysIn ? chart.prev.reservations : [], prevEntries).map((p) => ({ date: yoy.shiftYear(p.date, 1), amount: p.amount }))
        .filter((p) => !isOver || win.to <= exercise.to || byToday(p)),
    } : null;
    if (comparable) {
      const total = (rows) => round2(rows.reduce((n, p) => n + p.amount, 0));
      cur.collected = total(receipts.current);
      prev.collected = total(receipts.previous.filter((p) => isOver || byToday(p)));
    }
    const stayCash = keep(summary.internalCashTotal);
    const domainRevenue = round2(keep(summary.revenueTotal) + plugin.revenue);
    const domainCash = round2(stayCash + plugin.internalCash);

    const withActivity = (data) => {
      const out = { ...data };
      out.scopeKind = activityId ? 'activity' : (propertyId ? 'property' : 'all');
      out.activityId = activityId || null;
      out.allLabel = windowCards.length ? 'Tout le domaine' : 'Tous les logements';
      out.activities = windowCards.map((c) => ({
        id: c.id, pluginId: c.pluginId, name: c.name, order: c.order, caption: c.caption, revenue: totalsOf(entriesOf([c], win)).revenue,
      }));
      out.totalRevenue = round2(everywhere.revenueTotal + totalsOf(entriesOf(withDomainAdjustment(windowCards, win.from, win.to), win)).revenue);

      const heroOwn = { ...data.hero };
      // Rule 13 of finance-ht-collection-and-last-year-line.md — the band covers the big figure's scope: the stays' split plus the cards' entries.
      const pluginHt = htCollectionOf(windowEntries);
      const htTotal = round2(keep(summary.htCollection.total) + pluginHt.total);
      const htCollected = round2(keep(summary.htCollection.collected) + pluginHt.collected);
      const htBand = { total: htTotal, collected: htCollected, remaining: round2(htTotal - htCollected), ratio: ratio(htCollected, htTotal) };
      out.hero = {
        ...heroOwn,
        revenue: domainRevenue,
        revenueHt: round2(keep(summary.revenueTotalHt) + plugin.revenueHt),
        stays: keep(heroOwn.stays),
        htCollection: htBand,
        internalCash: domainCash,
        goal: goalAmount && !activityId ? { amount: goalAmount, ratio: ratio(domainRevenue, goalAmount), remaining: round2(Math.max(0, goalAmount - domainRevenue)) } : null,
        yoy: comparable ? {
          ...heroOwn.yoy, current: cur.revenue, previous: prev.revenue, change: yoy.change(cur.revenue, prev.revenue),
        } : null,
      };
      // Rule 9 — the cumulative curve adds the entries' own, last year's from the previous range's entries.
      out.hero.cumulative = withToCome(heroOwn.cumulative.map((point) => ({
        ...point,
        current: point.current == null ? null : round2(keep(point.current) + cumulativeAt(windowEntries, point.day)),
        upcoming: point.upcoming == null ? null : round2(keep(point.upcoming) + cumulativeAt(windowEntries, point.day)),
        previous: point.previous == null || !prevEntries ? point.previous : round2(keep(point.previous) + cumulativeAt(prevEntries, yoy.shiftYear(point.day, -1))),
      })), win.asOf);

      // « Revenu par mois » — the entries by month beside the stays' (rule 11), last year's final value (rule 9).
      const zero = { revenue: 0, revenueHt: 0, internalCash: 0, past: 0, upcoming: 0 };
      const exerciseCards = pick(win.kind === 'fy' ? windowCards : cardsOver(exercise.from, exercise.to), exercise.from, exercise.to);
      const monthsNow = monthsOf(entriesOf(exerciseCards, exercise), today);
      const monthsPrev = monthsOf(entriesOf(pick(cardsOver(prevExercise.from, prevExercise.to), prevExercise.from, prevExercise.to), prevExercise), today);
      out.revenueMonths = labelRevenueMonths(data.revenueMonths.map((m) => {
        const own = monthsNow.get(m.month) || zero;
        const before = (monthsPrev.get(yoy.shiftMonth(m.month, -1)) || zero).revenue;
        return {
          ...m,
          past: round2(keep(m.past) + own.past),
          upcoming: round2(keep(m.upcoming) + own.upcoming),
          revenue: round2(keep(m.revenue) + own.revenue),
          revenueHt: round2(keep(m.revenueHt) + own.revenueHt),
          internalCash: round2(keep(m.internalCash) + own.internalCash),
          previous: m.previous == null ? null : round2(keep(m.previous) + before),
        };
      }));
      // specs/accounting/finance-revenue-by-stay-night.md rule 14 — an entry has no night: it counts on its own date in both views.
      out.revenueMonthsByNight = labelRevenueMonths(data.revenueMonthsByNight.map((m) => {
        const own = monthsNow.get(m.month) || zero;
        const before = (monthsPrev.get(yoy.shiftMonth(m.month, -1)) || zero).revenue;
        return {
          ...m,
          past: round2(keep(m.past) + own.past),
          upcoming: round2(keep(m.upcoming) + own.upcoming),
          revenue: round2(keep(m.revenue) + own.revenue),
          previous: m.previous == null ? null : round2(keep(m.previous) + before),
        };
      }));

      const collectedAmount = round2(keep(summary.totalCollected) + plugin.collected);
      const toCollectOwn = staysIn ? data.tiles.toCollect : toCollectTile([], today);
      const toCollect = {
        ...toCollectOwn, amount: round2(toCollectOwn.amount + plugin.toCollect), payments: toCollectOwn.payments + plugin.toCollectCount,
      };
      const cashTile = {
        amount: domainCash,
        ...(comparable ? { previous: prev.internalCash, change: yoy.change(cur.internalCash, prev.internalCash) } : { previous: null, change: null }),
      };
      if (activityId) {
        const card = scopedCards[0];
        const units = card && card.measure.units;
        out.tiles = {
          collected: { amount: collectedAmount, shareOfRevenue: ratio(collectedAmount, domainRevenue) },
          toCollect,
          internalCash: cashTile,
          ...(units ? { units: { count: units.value, label: units.label } } : {}),
        };
        out.hero.activity = card ? { name: card.name, ...card.measure } : null;
        out.insights = [];
        out.occupancy = [];
        out.occupancyAll = null;
        out.cashProjection = null;
      } else {
        out.tiles = {
          ...data.tiles,
          collected: { amount: collectedAmount, shareOfRevenue: ratio(collectedAmount, domainRevenue) },
          toCollect,
          internalCash: cashTile,
        };
        // specs/accounting/finance-insurance-commission.md rules 1-2 — shown beside the revenue, never added to it.
        const insurance = insuranceCommissionsModel.buildModel(database).read({ from: win.from, to: win.to, propertyId });
        if (insurance) out.tiles.insurance = { amount: insurance.amount, count: insurance.count, lines: insurance.rows.length };
        // specs/planning/mobile-dashboard-exercise-cash.md rule 21 — last year's money for the same window, a year later,
        // from the first covered day to today's date a year later (last year may still be running).
        let lastYear = null;
        if (chart) {
          const from = [yoy.shiftYear(`${cover}-01`, 1), exercise.from].sort()[1];
          const to = [yoy.shiftYear(today, 1), exercise.to].sort()[0];
          if (from <= to) {
            const { complete } = chart.range;
            lastYear = { from, to, since: complete ? null : cover, compared: complete ? null : receipts.current, received: receipts.previous };
          }
        }
        out.cashProjection = cashProjectionOf(summary.reservations, { exercise, window: win, today, entries: windowEntries, previous: lastYear });
      }
      return out;
    };

    const metrics = Object.fromEntries(COMPARED.map(([key, unit, source]) => [key, {
      ...(comparable ? compare(cur[key], prev[key], unit, status) : compare(null, null, unit, status)),
      source,
    }]));

    const payload = {
      window: win,
      fiscalYear: ctx.exercise,
      fiscalYears: withServedExercise(summary.fiscalYears, ctx.exercise),
      months: exerciseMonths(exercise.from, exercise.to).map((m) => ({ month: m.month, label: m.label })),
      propertyId,
      showHt: summary.showHt,
      hero: {
        revenue, revenueHt: summary.revenueTotalHt, stays: summary.reservations.length, nights: windowNights.nights,
        // specs/accounting/finance-ht-collection-and-last-year-line.md rules 8-9, 11.
        htCollection: { ...summary.htCollection, ratio: ratio(summary.htCollection.collected, summary.htCollection.total) },
        occupancy: scopeOcc ? scopeOcc.rate : null,
        revenuePerNight: occupancy.revenuePerNight(scopeNights.revenue, scopeNights.pricedNights),
        directShare: ratio(direct, revenue),
        // specs/accounting/finance-revpar-year-over-year.md rules 1-3.
        revPar: heroRevPar,
        openNights: scopeOcc ? scopeOcc.sellable : 0,
        occupiedNights: scopeOcc ? scopeOcc.sold : 0,
        yoy: comparable ? {
          current: comparable.cur.revenueTotal, previous: comparable.prev.revenueTotal,
          change: yoy.change(comparable.cur.revenueTotal, comparable.prev.revenueTotal),
          months: comparable.range.months, totalMonths: comparable.range.totalMonths,
        } : null,
        goal: goalAmount ? { amount: goalAmount, ratio: ratio(revenue, goalAmount), remaining: round2(Math.max(0, goalAmount - revenue)) } : null,
        cumulative,
        curveCompact: win.kind === 'fy' && !yoy.isMonthOver(win.from.slice(0, 7), today),
        axis: curveAxis(win.from, win.to, daily),
      },
      insights: buildInsights({
        bestMonth,
        direct: { revenue: direct, averagePlatformRate: averagePlatformRate(summary.reservations) },
        late: { count: operational.overdue.count, amount: operational.overdue.totalAmount, payouts: operational.overdue.payouts },
        unpriced: windowNights.unpriced,
      }),
      properties: allProperties.map((p) => {
        const agg = byId.get(p.id) || { revenue: 0 };
        const o = windowOcc.byProperty.get(p.id);
        const n = allNights.byProperty.get(p.id);
        return { propertyId: p.id, name: p.name, colorIndex: p.colorIndex, revenue: agg.revenue, occupancy: o ? o.rate : null, revenuePerNight: occupancy.revenuePerNight(n.revenue, n.pricedNights) };
      }),
      totalRevenue: everywhere.revenueTotal,
      totalOccupancy: windowOcc.rate,
      tiles: {
        collected: { amount: summary.totalCollected, shareOfRevenue: ratio(summary.totalCollected, revenue) },
        toCollect: toCollectTile(summary.reservations, today),
        late: { amount: operational.overdue.totalAmount, stays: operational.overdue.count, payouts: operational.overdue.payouts.count },
        stays: { count: summary.reservations.length, upcoming: operational.upcoming.reservations.length },
        properties: propertyId
          ? { count: 1, name: scopeRevenue ? scopeRevenue.propertyName : '', revenue: scopeRevenue ? scopeRevenue.revenue : 0, revPar: heroRevPar }
          : { count: allProperties.length, leader: leader ? leader.propertyName : null },
        channels: { commission },
        // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 21 — a state, not a window: the period never moves it.
        incoming: incomingTile(today),
      },
      revenueMonths,
      revenueMonthsByNight,
      occupancy: occupancySeries,
      occupancyAll,
      // Rule 23 — the notice names whole months; « Encaissé » stops on the same day.
      comparison: { ...status, notice: status.comparable && status.span.to < win.to ? `${status.notice} « Encaissé » se compare à la même date.` : status.notice, metrics },
    };
    return { ok: true, data: withActivity(payload) };
  }

  // What the guest still owes, plus the cheques handed over and not cashed yet (cheque-planned-bank-date rule 24).
  const stillToCollect = (r) => remainingToPay(r) + Number(r.pendingChequeAmount || 0);

  // Rule 11 — « Reste à encaisser »: what the window's stays still owe, past and future.
  function toCollectTile(reservations, today) {
    const lines = expectedOf(reservations, today);
    const late = lines.filter((l) => l.late);
    const next = lines.find((l) => !l.late && !l.dueNow);
    return {
      amount: round2(reservations.reduce((n, r) => n + stillToCollect(r), 0)),
      payments: lines.length,
      nextDate: next ? next.date : null,
      nextDateLabel: next ? next.dateLabel : null,
      late: { amount: round2(late.reduce((n, l) => n + l.amount, 0)), payments: late.length },
    };
  }

  // Rule 18 — « Trésorerie de l'exercice »: the window's stays, received and expected, on the exercise's months.
  // The scope's plugin activity entries (finance-internal-cash-and-plugin-activity rule 11) are received on their date, or expected there.
  const receivedOf = (reservations, entries) => [...paymentsLedger(reservations), ...entries.filter((e) => e.collected).map((e) => ({ date: e.receivedOn || e.date, amount: e.collected }))];

  function cashProjectionOf(reservations, { exercise, window: win, today, entries, previous }) {
    return buildCashProjection({
      received: receivedOf(reservations, entries),
      expected: [...expectedOf(reservations, today), ...entries.filter((e) => e.toCollect).map((e) => ({ date: e.date, amount: e.toCollect }))],
      exercise, window: win, today, previous,
    });
  }

  // Rules 16-17 — rows grouped by month with the month's subtotal, in the order the list is read.
  function groupByMonth(rows, { descending = false, lateFirst = false } = {}) {
    const groups = [];
    const slot = (key, label) => {
      let g = groups.find((x) => x.key === key);
      if (!g) { g = { key, label, total: 0, rows: [] }; groups.push(g); }
      return g;
    };
    for (const row of rows) {
      const g = lateFirst && row.late ? slot('late', 'En retard')
        : lateFirst && row.dueNow ? slot('dueNow', 'À recevoir maintenant')
          : slot(row.date.slice(0, 7), capitalised(monthLabel(row.date.slice(0, 7))));
      g.rows.push(row);
      g.total = round2(g.total + row.amount);
    }
    const rank = (k) => (k === 'late' ? 0 : k === 'dueNow' ? 1 : 2);
    groups.sort((a, b) => rank(a.key) - rank(b.key) || (descending ? b.key.localeCompare(a.key) : a.key.localeCompare(b.key)));
    return groups;
  }

  // « Encaissé » (rule 13): every payment received for the window's stays, dated, so that the
  // table adds up to the tile (Σ comptaCollected). Same buckets, same exclusions (caisse interne,
  // internal refunds), same commission netting as utils/reservationSettlement.comptaCollected.
  function paymentsLedger(reservations, { withCommission = false } = {}) {
    const ids = reservations.map((r) => r.id);
    // specs/payments/reservation-refunds.md rule 48 — what a refund took from a cancellation indemnity, which the franchise
    // turnover subtracts at face value, like the indemnity itself.
    const indemnitySql = withCommission
      ? indemnityOfRefundSql('rf.id')
      : '0';
    const refunds = ids.length
      ? database.prepare(`SELECT rf.reservationId, rf.refundDate, rf.totalTtc, ${indemnitySql} AS indemnityTtc FROM reservation_refunds rf WHERE ${refundScopeSql('turnover', 'book', 'rf.method')} AND rf.reservationId IN (${ids.map(() => '?').join(',')})`).all(...ids)
      : [];
    // specs/payments/direct-installments.md rule 45 — a stay paid through a plan has no acompte / solde: each
    // collected installment is a payment of its own, on the day it was received.
    const planned = reservations.filter((r) => round2(r.installmentsPaidAmount) > 0).map((r) => r.id);
    const installments = planned.length
      ? database.prepare(`SELECT i.id, i.reservationId, i.number, i.paidDate, i.amountCents,
                                 (SELECT COUNT(*) FROM read_reservation_installments a WHERE a.reservationId = i.reservationId) AS count
                            FROM read_reservation_installments i
                           WHERE i.paid = 1 AND i.reservationId IN (${planned.map(() => '?').join(',')})
                           ORDER BY i.reservationId, i.number`).all(...planned)
      : [];
    // specs/payments/mixed-method-payments.md rule 27 — a payment split over several methods is listed once per
    // settlement, for what it put on the books, on the day it was received (a reste collected later is a
    // row of its own). The buckets, note or installment it paid are not listed a second time.
    const settlementsModel = require('../../payments/models/paymentSettlementsModel').buildModel(database);
    const splitStays = new Set(database.prepare('SELECT DISTINCT reservationId FROM read_payment_settlements').all().map((x) => Number(x.reservationId)));
    const settlementsOf = (id) => (splitStays.has(Number(id)) ? settlementsModel.listFor(id) : []);
    // « Encaissé » only (never the received turnover of `withCommission`): a dated cheque is listed on the day of its credit, and not before (rule 24).
    const cheques = withCommission ? new Map() : pendingChequesModel.byStay(database);
    const SPLIT_LABEL = {
      deposit: 'Acompte', balance: 'Solde', complement: 'Complément', endOfStayComplement: 'Complément fin de séjour',
    };
    const rows = [];
    for (const r of reservations) {
      const settlements = settlementsOf(r.id);
      const splitBuckets = new Set(settlements.filter((s) => s.targetKind === 'bucket' || s.targetKind === 'arrivalGroup')
        .flatMap((s) => s.parts.map((p) => p.kind)));
      const splitNotes = new Set(settlements.filter((s) => s.targetKind === 'midStayNote').map((s) => String(s.targetKey)));
      const splitInstallments = new Set(settlements.filter((s) => s.targetKind === 'installment').map((s) => String(s.targetKey)));
      const base = {
        reservationId: r.id, clientName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
        propertyName: r.propertyName, platform: r.platform,
      };
      const day = (d) => (d ? String(d).slice(0, 10) : r.attributionDate);
      // `withCommission` adds what the platform already took out of `amount` (commission and penalty), for
      // the figures that count the guest's full price (specs/accounting/vat-optional-mode.md rule 37 (a)); « Encaissé » never shows it.
      const add = (date, kind, label, amount, commission = 0, indemnity = 0) => {
        if (round2(amount) === 0) return;
        rows.push({
          ...base, date: day(date), kind, label, amount: round2(amount),
          ...(withCommission ? { commission: round2(commission) } : {}),
          ...(withCommission && round2(indemnity) > 0 ? { indemnity: round2(indemnity) } : {}),
        });
      };
      if (r.depositPaid && !r.depositPaidCash && !splitBuckets.has('deposit')) add(r.depositPaidDate, 'deposit', 'Acompte', Number(r.depositAmount || 0) - Number(r.acompteCommissionAmount || 0), r.acompteCommissionAmount);
      if (r.balancePaid && !r.balancePaidCash && !splitBuckets.has('balance')) add(r.balancePaidDate, 'balance', isPlatformStay(r) ? 'Versement plateforme' : 'Solde', Number(r.balanceAmount || 0) - soldeCommissionOnBooks(r) - platformPenalty(r), soldeCommissionOnBooks(r) + platformPenalty(r));
      if (r.complementPaid && !r.complementPaidCash && !splitBuckets.has('complement')) add(r.complementPaidDate, 'complement', 'Complément', Number(r.complementAmount || 0));
      if (r.endOfStayComplementPaid && !r.endOfStayComplementPaidCash && !splitBuckets.has('endOfStayComplement')) add(r.endOfStayComplementPaidDate, 'endOfStay', 'Complément fin de séjour', Number(r.endOfStayComplementAmount || 0));
      for (const i of installments.filter((x) => x.reservationId === r.id && !splitInstallments.has(String(x.id)))) {
        add(i.paidDate, 'installment', installmentLabel(i.number, i.count, { stay: r }), Number(i.amountCents || 0) / 100);
      }
      for (const n of parseNotes(r.midStaySettledNotes)) {
        if (Number(n.paidCash || 0) === 0 && !splitNotes.has(String(n.id))) add(n.paidDate, 'note', 'Note en séjour', Number(n.total) || 0);
      }
      // A split payment keeps the platform's cut like the unsplit one (rule 18): the acompte's commission, and the solde's share on
      // the books plus the penalty, come off the first settlement that carries the bucket — what `comptaCollected` subtracts.
      const cut = { deposit: false, balance: false };
      for (const s of settlements) {
        const cheque = (cheques.get(r.id) || []).find((c) => c.ledgerKey === `settlement-${s.id}-cheque`);
        const kinds = new Set(s.parts.map((p) => p.kind));
        let commission = 0;
        if (kinds.has('deposit') && !cut.deposit) { cut.deposit = true; commission += Number(r.acompteCommissionAmount || 0); }
        if (kinds.has('balance') && !cut.balance) { cut.balance = true; commission += soldeCommissionOnBooks(r) + platformPenalty(r); }
        const label = s.targetKind === 'midStayNote' ? 'Note en séjour'
          : s.targetKind === 'installment' ? 'Échéance'
            : s.targetKind === 'arrivalGroup' ? 'Paiement unique' : (SPLIT_LABEL[s.targetKey] || 'Paiement');
        const total = settlementFigures(s).collectedCents / 100;
        const chequeAmount = cheque ? Math.min(cheque.amountCents / 100, total) : 0;
        const how = s.tenders.length === 1 && s.tenders[0].method === 'cheque' ? 'chèque' : 'plusieurs moyens';
        add(s.paidDate, 'split', `${label} · ${how}`, total - chequeAmount - (total > chequeAmount ? commission : 0), commission);
        if (chequeAmount && cheque.creditDay) add(cheque.creditDay, 'cheque', `${label} · chèque`, chequeAmount - (total > chequeAmount ? 0 : commission), total > chequeAmount ? 0 : commission);
      }
      const adjustment = arrivalPaymentAdjustment(r).net;
      if (adjustment) add((parseGroup(r.arrivalPaymentGroup) || {}).at, 'adjustment', adjustment > 0 ? 'Pourboire à l\'arrivée' : 'Réduction à l\'arrivée', adjustment);
      for (const f of refunds.filter((x) => x.reservationId === r.id)) add(f.refundDate, 'refund', 'Remboursement', -Number(f.totalTtc || 0), 0, Number(f.indemnityTtc || 0));
    }
    rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.reservationId - a.reservationId);
    return rows;
  }

  // Rule 21 — « Versements à venir »: what is still to arrive on the bank, how many clients, and the next day.
  function incomingTile(today) {
    const { totals } = incomingPaymentsModel.buildModel(database).get({ today });
    return { amount: totals.amount, clients: totals.clients, nextDate: totals.nextDate, nextDateLabel: totals.nextDateLabel };
  }

  // Rule 6 — the caisse movements of these stays, in the shape of a ledger line: the stay's own movements (`internalCashMovements`) and the
  // refunds paid back from the caisse, each on its own date.
  function internalCashRows(reservations) {
    const ids = reservations.map((r) => r.id);
    const refunds = ids.length
      ? database.prepare(`SELECT reservationId, refundDate, totalTtc FROM reservation_refunds WHERE method = 'internal' AND reservationId IN (${ids.map(() => '?').join(',')}) ORDER BY refundDate, id`).all(...ids)
      : [];
    const splitDates = new Map();
    if (ids.length) {
      database.prepare(`SELECT reservationId, MAX(paidDate) AS paidDate FROM read_payment_settlements WHERE reservationId IN (${ids.map(() => '?').join(',')}) GROUP BY reservationId`).all(...ids)
        .forEach((row) => splitDates.set(row.reservationId, row.paidDate));
    }
    return reservations.flatMap((r) => internalCashMovements(r, {
      refunds: refunds.filter((f) => f.reservationId === r.id), splitDate: splitDates.get(r.id) || null,
    }).map((m) => ({
      reservationId: r.id, date: m.date, dateLabel: dateLabel(m.date), refLabel: r.reservationNumber ? `Résa ${r.reservationNumber}` : 'Résa', clientName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
      propertyName: r.propertyName, link: `/reservations/${r.id}`, nature: m.nature, amount: m.amount,
    })));
  }

  function getDashboardDetail(tile, params = {}) {
    if (!DETAIL_TILES.has(tile)) return { ok: false, status: 404, error: 'Tableau inconnu.' };
    if (tile === 'incoming') return { ok: true, data: incomingPaymentsModel.buildModel(database).get({ today: H.todayIso(), recent: params.recent === '1' || params.recent === 'true' }) };
    const ctx = context(params);
    if (!ctx.ok) return ctx;
    const { window: win, exercise, propertyId, today, scopeProperties } = ctx;

    // Rule 12 — a plugin card selected: its tables list its own entries (date, label, nature, amount), the stays are not in scope.
    if (ctx.activityId) {
      if (!['collected', 'toCollect', 'internalCash', 'units'].includes(tile)) return { ok: false, status: 404, error: 'Tableau inconnu.' };
      const cards = pluginFinanceActivity.list({ from: win.from, to: win.to, today }).filter((c) => c.id === ctx.activityId);
      const rows = rowsOf(cards, tile, win).map((row) => ({ ...row, dateLabel: dateLabel(row.date) }));
      return { ok: true, data: { rows, total: round2(rows.reduce((n, row) => n + row.amount, 0)) } };
    }
    if (tile === 'insurance') {
      const insurance = insuranceCommissionsModel.buildModel(database).read({ from: win.from, to: win.to, propertyId });
      return insurance ? { ok: true, data: { rows: insurance.rows, total: insurance.amount } } : { ok: false, status: 404, error: 'Tableau inconnu.' };
    }
    // Rule 11 — « Tout le domaine » adds the plugin cards' lines to the tables of its money tiles, so each table still adds up to its tile.
    const pluginCards = propertyId ? [] : pluginFinanceActivity.list({ from: win.from, to: win.to, today });
    const pluginLines = (field) => rowsOf(pluginCards, field, win).map((row) => ({
      reservationId: null, clientName: row.refLabel, propertyName: row.cardName, platform: null, date: row.date, dateLabel: dateLabel(row.date),
      kind: 'activity', label: row.nature, nature: row.nature, refLabel: row.refLabel, amount: row.amount, link: row.link,
    }));

    if (tile === 'late' || (tile === 'stays' && params.scope === 'upcoming')) {
      const op = finance.getOperational({ propertyId });
      if (tile === 'late') return { ok: true, data: { rows: op.overdue.reservations, totals: { amount: op.overdue.totalAmount, count: op.overdue.count, payouts: op.overdue.payouts } } };
      return { ok: true, data: { scope: 'upcoming', rows: op.upcoming.reservations, totals: op.upcoming.totals } };
    }

    if (tile === 'units') return { ok: false, status: 404, error: 'Tableau inconnu.' };

    const { summary, comparable, paceStays } = figures(ctx);

    if (tile === 'toCollect') {
      const extra = pluginLines('toCollect');
      const rows = [...expectedOf(summary.reservations, today), ...extra].sort((a, b) => a.date.localeCompare(b.date) || (a.reservationId || 0) - (b.reservationId || 0));
      const amount = round2(summary.reservations.reduce((n, r) => n + stillToCollect(r), 0) + extra.reduce((n, row) => n + row.amount, 0));
      return { ok: true, data: { groups: groupByMonth(rows, { lateFirst: true }), rows, totals: { amount, payments: rows.length } } };
    }

    if (tile === 'collected') {
      const extra = pluginLines('collected');
      const rows = [...paymentsLedger(summary.reservations).map((row) => ({ ...row, dateLabel: dateLabel(row.date) })), ...extra]
        .sort((a, b) => b.date.localeCompare(a.date) || (b.reservationId || 0) - (a.reservationId || 0));
      const amount = round2(summary.totalCollected + extra.reduce((n, row) => n + row.amount, 0));
      return { ok: true, data: { groups: groupByMonth(rows, { descending: true }), rows, totals: { amount, count: rows.length } } };
    }

    // Rule 6 — « Caisse interne »: one line per movement of the caisse, dated by the movement itself (the window stays the stay's attribution date).
    if (tile === 'internalCash') {
      const rows = [...internalCashRows(summary.reservations), ...pluginLines('internalCash')]
        .sort((a, b) => b.date.localeCompare(a.date) || (b.reservationId || 0) - (a.reservationId || 0));
      return { ok: true, data: { rows, total: round2(rows.reduce((n, row) => n + row.amount, 0)) } };
    }

    if (tile === 'stays') {
      // Rule 35 — « Sans montant »: the window's stays with 0 € on the books.
      const unpricedOnly = params.scope === 'unpriced';
      const isUnpriced = (r) => Math.round(Number(r.totalSejour || 0) * 100) === 0;
      const source = unpricedOnly ? summary.reservations.filter(isUnpriced) : summary.reservations;
      // Rule 39 — a stay with 0 € on the books has no payment to follow: `amountMissing` replaces its
      // payment chips by « Montant à saisir ».
      const rows = source.map((r) => ({
        id: r.id, clientName: `${r.firstName || ''} ${r.lastName || ''}`.trim(), propertyName: r.propertyName,
        startDate: r.startDate, endDate: r.endDate, platform: r.platform, nights: r.nights, totalSejour: r.totalSejour,
        settled: r.settled, remainingDue: r.remainingDue,
        depositDisabled: Boolean(r.depositDisabled), depositPaid: Boolean(r.depositPaid), depositDueDate: r.depositDueDate,
        balancePaid: Boolean(r.balancePaid), balanceDueDate: r.balanceDueDate,
        amountMissing: isUnpriced(r),
      }));
      // Rule 39 — « Sans montant » counts the nights the insight announces: those no priced stay covers.
      const windowNights = occupancy.stayNights(summary.reservations);
      const nights = unpricedOnly ? windowNights.unpriced.nights : windowNights.nights;
      return { ok: true, data: { scope: unpricedOnly ? 'unpriced' : 'window', rows, totals: { count: rows.length, nights, totalSejour: round2(source.reduce((n, r) => n + Number(r.totalSejour || 0), 0)) } } };
    }

    if (tile === 'properties') {
      const stays = stayNights(win.from, win.to, propertyId);
      const occ = occupancy.occupancyOver(scopeProperties, stays, closures(), win.from, win.to, { startOf: coverageStarts() });
      const curBy = new Map((comparable ? comparable.cur : summary).revenueByProperty.map((p) => [p.propertyId, p]));
      const prevBy = comparable ? new Map(comparable.prev.revenueByProperty.map((p) => [p.propertyId, p])) : null;
      const nightsOf = occupancy.stayNights(summary.reservations);
      // Rule 53 — revenue per night and RevPAR on the revenue of the window's nights, as on the page.
      const nr = nightsRevenue(paceStays, scopeProperties, win.from, win.to);
      const rows = scopeProperties.map((p) => {
        const agg = summary.revenueByProperty.find((x) => x.propertyId === p.id) || { revenue: 0, revenueHt: 0 };
        const o = occ.byProperty.get(p.id);
        const prev = prevBy && prevBy.get(p.id);
        const n = nightsOf.byProperty.get(p.id) || { nights: 0, pricedNights: 0 };
        return {
          propertyId: p.id, name: p.name, colorIndex: p.colorIndex, nights: n.nights,
          occupancy: o.rate, revenuePerNight: occupancy.revenuePerNight(nr.byProperty.get(p.id).revenue, nr.byProperty.get(p.id).pricedNights), revPar: occupancy.revPar(nr.byProperty.get(p.id).revenue, o.sellable),
          revenue: agg.revenue, revenueHt: agg.revenueHt,
          change: prev ? yoy.change((curBy.get(p.id) || { revenue: 0 }).revenue, prev.revenue) : null,
        };
      });
      return {
        ok: true,
        data: {
          rows,
          showHt: summary.showHt,
          totals: {
            nights: nightsOf.nights, occupancy: occ.rate, revenuePerNight: occupancy.revenuePerNight(nr.revenue, nr.pricedNights),
            revPar: occupancy.revPar(nr.revenue, occ.sellable), revenue: summary.revenueTotal, revenueHt: summary.revenueTotalHt,
          },
          comparableMonths: comparable ? { months: comparable.range.months, totalMonths: comparable.range.totalMonths } : null,
        },
      };
    }

    // « Canaux » — the channel breakdown of the window with what each channel cost (rule 13).
    const commissionByKey = new Map();
    for (const r of summary.reservations) {
      const key = bookingChannelOf(r, isDirectChannel).key;
      commissionByKey.set(key, (commissionByKey.get(key) || 0) + commissionOf(r));
    }
    const revenue = summary.revenueTotal;
    const withCost = (row) => {
      const c = round2(commissionByKey.get(row.key) || 0);
      return { ...row, commission: c, gross: round2(row.revenue + c), share: ratio(row.revenue, revenue) };
    };
    const b = summary.revenueByChannel;
    const siteRows = b.site.rows.filter((r) => r.reservations > 0 || r.requests > 0).map(withCost);
    const others = b.others.filter((r) => r.reservations > 0).map(withCost);
    const commission = round2([...siteRows, ...others].reduce((n, r) => n + r.commission, 0));
    return {
      ok: true,
      data: {
        site: { rows: siteRows, subtotal: { ...b.site.subtotal, commission: 0, gross: b.site.subtotal.revenue, share: ratio(b.site.subtotal.revenue, revenue) } },
        others,
        total: { ...b.total, commission, gross: round2(b.total.revenue + commission), share: revenue > 0 ? 1 : null },
      },
    };
  }

  // specs/accounting/stay-profile.md rules 1-3 and 12 — the « Profil des séjours » reads the same window, logement
  // filter and last-year basis as this page.
  return { getDashboard, getDashboardDetail, paymentsLedger, context, coverage, trackingStart, lastYearRange };
}

const defaultModel = createDashboardModel(db, financeModel);
defaultModel.buildModel = (database) => createDashboardModel(database, financeModel.buildModel(database));
defaultModel.bestMonthOf = bestMonthOf;
defaultModel.withServedExercise = withServedExercise;
defaultModel.isPlatformStay = isPlatformStay;
defaultModel.commissionOf = commissionOf;

module.exports = defaultModel;
