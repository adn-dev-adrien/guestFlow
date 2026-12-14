const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-last-year-whole-exercise.md §3 — last year at its final figure on every comparable
// month (rules 1-3), the cumulative curve over the whole window with this year's `upcoming` part (rules 4-5),
// the badges over the whole window and the notice (rules 6-9), the average basket and the platforms' months.
// The clock is pinned for the whole file on a day in the middle of exercise 2026, so that months to come exist.
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 18, 11) });
const { freshDb, insert } = require('./financeDashboardFixture');
const stayProfileModel = require('../domains/reservations/models/stayProfileModel');
const platformMonthlyModel = require('../domains/finance/models/platformMonthlyModel');
const { comparisonWindow } = require('../domains/finance/utils/financeComparison');

const IMPORT_DAY = '2024-12-02 10:00:00'; // date-literal-ok: rows written straight to the table, clock pinned
const MONTH_OVER = 'décembre 2024';

// Coverage opens in December 2024: every month of exercise 2026 is comparable (January 2026 compares with
// January 2025, after the coverage start).
function setup() {
  const env = freshDb({ properties: ['Gite'] });
  let id = 9000;
  const stay = (startDate, endDate, balanceAmount, extra = {}) => insert(env.db, {
    id: (id += 1), propertyId: 1, startDate, endDate, balanceAmount, balancePaid: 1, balancePaidDate: endDate, createdAt: IMPORT_DAY, ...extra,
  });
  // The initial import opens the coverage (December 2024) and the tracking start (the day after).
  stay('2024-12-10', '2024-12-12', 50);
  // Last year (exercise 2025): February (over), October (the current month), November and December (to come this year).
  stay('2025-02-10', '2025-02-12', 100);
  stay('2025-10-10', '2025-10-14', 300);
  stay('2025-11-10', '2025-11-14', 400);
  stay('2025-12-10', '2025-12-12', 200);
  // This year (exercise 2026): March (over), and one stay already booked in December (to come).
  stay('2026-03-10', '2026-03-12', 150);
  stay('2026-12-20', '2026-12-23', 250, { balancePaid: 0, balancePaidDate: null, createdAt: '2026-10-01 10:00:00' }); // date-literal-ok
  return env;
}

// A stay of last exercise that GuestFlow learnt about AFTER the same day a year ago (2025-10-18): « as it stood »
// would leave it out, the final figure counts it (rule 1) — what separates the two readings.
function setupWithLateStay() {
  const env = setup();
  insert(env.db, {
    id: 9100, propertyId: 1, startDate: '2025-11-20', endDate: '2025-11-22', balanceAmount: 70, balancePaid: 1,
    balancePaidDate: '2025-11-22', createdAt: '2025-12-01 10:00:00', // date-literal-ok: written after the same day a year ago
  });
  return env;
}

const monthOf = (rows, ym) => rows.find((m) => m.month === ym);

test('rules 1-2 — « Revenu par mois »: last year is final on a month to come, in both modes', () => {
  const { dashboard } = setup();
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.equal(monthOf(d.revenueMonths, '2026-11').previous, 400, 'November is not over: last November is still its final figure');
  assert.equal(monthOf(d.revenueMonths, '2026-12').previous, 200);
  assert.equal(monthOf(d.revenueMonths, '2026-10').previous, 300, 'the ongoing month too');
  assert.equal(monthOf(d.revenueMonthsByNight, '2026-11').previous, 400);
  assert.equal(monthOf(d.revenueMonthsByNight, '2026-12').previous, 200);
});

test('rule 1 — a last-year stay created after the same day a year ago counts everywhere (final, not as it stood)', () => {
  const base = setup().dashboard.getDashboard({ fiscalYear: 2026 }).data;
  const { dashboard } = setupWithLateStay();
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.equal(monthOf(d.revenueMonths, '2026-11').previous, 470);
  assert.equal(monthOf(d.revenueMonthsByNight, '2026-11').previous, 470);
  assert.ok(monthOf(d.occupancyAll.months, '2026-11').previous > monthOf(base.occupancyAll.months, '2026-11').previous);
  assert.ok(monthOf(d.occupancy[0].months, '2026-11').previous > monthOf(base.occupancy[0].months, '2026-11').previous);
  assert.equal(d.hero.yoy.previous, 1070);
  assert.equal(d.hero.cumulative[d.hero.cumulative.length - 1].previous, 1070);
  const profile = stayProfileModel.buildModel(setupWithLateStay().db).getStayProfile({ fiscalYear: 2026 }).data.basket;
  const november = profile.rows.find((r) => r.month === '2026-11');
  assert.equal(november.previous.stays, 2);
  assert.equal(november.previous.average, 235);
});

test('rule 4 — cumulative: a point sits on today itself, off the 7-day grid, with the share still to come', () => {
  const { dashboard } = setup();
  const h = dashboard.getDashboard({ fiscalYear: 2026 }).data.hero;
  const today = h.cumulative.find((p) => p.day === '2026-10-18'); // date-literal-ok: the pinned clock
  assert.ok(today, 'a point on the pinned today');
  assert.equal(today.current, 150);
  assert.equal(today.upcoming, null);
  assert.equal(today.toCome, null);
  assert.equal(h.cumulative.filter((p) => p.current != null).every((p) => p.toCome == null), true);
  const after = h.cumulative.filter((p) => p.upcoming != null);
  assert.ok(after.length > 0);
  assert.equal(after.every((p) => p.toCome === Math.round((p.upcoming - 150) * 100) / 100), true);
  assert.equal(h.cumulative[h.cumulative.length - 1].toCome, 250, 'the stay booked in December is the share to come');
  assert.deepEqual(h.cumulative.map((p) => p.x), [...h.cumulative.map((p) => p.x)].sort((a, b) => a - b), 'the points stay in order');
});

test('rule 1 — a month whose twin is before the coverage start stays a gap, never 0', () => {
  const { dashboard } = setup();
  const d = dashboard.getDashboard({ fiscalYear: 2025 }).data;
  assert.equal(monthOf(d.revenueMonths, '2025-11').previous, null, 'November 2024 is before the coverage (December 2024)');
  assert.equal(monthOf(d.revenueMonths, '2025-12').previous, 50, 'December 2024 is the first covered month');
  assert.equal(monthOf(d.revenueMonthsByNight, '2025-11').previous, null);
});

test('rule 1 — occupancy: last year is read on a month to come, all logements and each one', () => {
  const { dashboard } = setup();
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  const november = monthOf(d.occupancyAll.months, '2026-11');
  assert.ok(november.previous > 0, 'last November was 4 nights sold');
  assert.equal(november.current, 0);
  assert.ok(monthOf(d.occupancy[0].months, '2026-11').previous > 0);
});

test('rules 4-5 — cumulative: last year over the whole window, this year\'s upcoming only after today', () => {
  const { dashboard } = setup();
  const h = dashboard.getDashboard({ fiscalYear: 2026 }).data.hero;
  const first = h.cumulative[0];
  const last = h.cumulative[h.cumulative.length - 1];
  assert.equal(first.previous, 0, 'comparable from the first day: the curve starts');
  assert.equal(last.previous, 100 + 300 + 400 + 200, 'last year\'s whole exercise at its final figure');
  assert.equal(h.cumulative.every((p) => p.previous != null), true);
  const afterToday = h.cumulative.filter((p) => p.current == null);
  assert.ok(afterToday.length > 0);
  assert.equal(h.cumulative.filter((p) => p.current != null).every((p) => p.upcoming == null), true, 'no upcoming up to today');
  assert.equal(afterToday.every((p) => p.upcoming != null), true, 'upcoming on every point after today');
  assert.equal(last.upcoming, h.revenue, 'the curve ends on the window\'s revenue, past + upcoming');
  assert.equal(last.upcoming, 150 + 250);
  const today = [...h.cumulative].reverse().find((p) => p.current != null);
  assert.equal(today.current, 150);
});

test('rule 4 — cumulative: points before the coverage start are gaps', () => {
  const { dashboard } = setup();
  const h = dashboard.getDashboard({ fiscalYear: 2025 }).data.hero;
  const gap = h.cumulative.filter((p) => p.previous == null);
  assert.ok(gap.length > 0 && gap.length < h.cumulative.length);
  assert.equal(h.cumulative[0].previous, null);
  assert.equal(h.cumulative[h.cumulative.length - 1].previous, 50);
});

test('rule 6 — the badge compares the whole window: this year with its stays to come against last year final', () => {
  const { dashboard } = setup();
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.equal(d.comparison.comparable, true);
  assert.equal(d.comparison.months, 12);
  assert.equal(d.hero.yoy.current, 400, 'passé + à venir');
  assert.equal(d.hero.yoy.previous, 1000);
  assert.equal(d.hero.yoy.current, d.hero.revenue, 'on a fully covered window it is the hero\'s revenue');
  assert.equal(d.hero.yoy.change, -60);
  assert.equal(d.comparison.metrics.revenue.previous, 1000);
});

test('rule 9 — « Encaissé » of last year is its final amount over the shifted window', () => {
  const { dashboard } = setup();
  const m = dashboard.getDashboard({ fiscalYear: 2026 }).data.comparison.metrics.collected;
  assert.equal(m.previous, 1000, 'the whole of last year\'s payments, not those received by today − 1 year');
  assert.equal(m.current, 150);
});

test('rules 7-8 — the notice: coverage, window not over, both, none; never notYetKnown', () => {
  const cover = '2024-12';
  const notOver = comparisonWindow({ window: { from: '2026-01-01', to: '2026-12-31' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-12-03' }).status;
  assert.equal(notOver.notice, 'Année en cours : les mois à venir ne comptent que les séjours déjà réservés.');
  const partial = comparisonWindow({ window: { from: '2025-01-01', to: '2025-12-31' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-12-03' }).status;
  assert.equal(partial.notice, `Comparé à l'an dernier sur 1 mois sur 12 : les données commencent en ${MONTH_OVER}.`);
  const both = comparisonWindow({ window: { from: '2025-06-01', to: '2026-05-31' }, coverage: '2024-09', today: '2025-12-01', trackingStart: '2024-09-03' }).status;
  assert.equal(both.notice, "Comparé à l'an dernier sur 9 mois sur 12 : les données commencent en septembre 2024, et les mois à venir ne comptent que les séjours déjà réservés.");
  const none = comparisonWindow({ window: { from: '2025-01-01', to: '2025-12-31' }, coverage: '2023-01', today: '2026-10-18', trackingStart: '2023-01-03' }).status;
  assert.equal(none.notice, null);
  for (const s of [notOver, partial, both, none]) {
    assert.notEqual(s.reason, 'notYetKnown');
    assert.equal(s.comparableFrom, null);
  }
});

test('rule 7 — a window is « not over » only when it ends after today; the sentence names the span', () => {
  const cover = '2024-01';
  const ongoing = comparisonWindow({ window: { kind: 'month', from: '2026-10-01', to: '2026-10-31' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-01-03' }).status;
  assert.equal(ongoing.comparable, true, 'a window whose first month is not over compares now');
  assert.equal(ongoing.notice, 'Période en cours : les jours à venir ne comptent que les séjours déjà réservés.');
  const fy = comparisonWindow({ window: { kind: 'fy', from: '2026-01-01', to: '2026-12-31' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-01-03' }).status;
  assert.equal(fy.notice, 'Année en cours : les mois à venir ne comptent que les séjours déjà réservés.');
  const endsToday = comparisonWindow({ window: { kind: 'month', from: '2026-10-01', to: '2026-10-18' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-01-03' }).status;
  assert.equal(endsToday.notice, null, 'nothing to come when the window ends today');
  const past = comparisonWindow({ window: { from: '2026-09-01', to: '2026-09-30' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-01-03' }).status;
  assert.equal(past.notice, null);
});

test('rules 1, 3 — stay profile: the basket of last year is final on a month to come', () => {
  const env = setup();
  const profile = stayProfileModel.buildModel(env.db);
  const out = profile.getStayProfile({ fiscalYear: 2026 });
  assert.equal(out.ok, true);
  const basket = out.data.basket;
  assert.equal(basket.comparable, true);
  const november = basket.rows.find((r) => r.month === '2026-11');
  assert.ok(november, 'November 2026 has a row because last November sold');
  assert.equal(november.previous.stays, 1);
  assert.equal(november.previous.average, 400);
});

test('rules 1-2 — platforms per month: last exercise\'s months are read final on a month to come', () => {
  const env = setup();
  const model = platformMonthlyModel.buildModel(env.db);
  const out = model.getPlatformsMonthly({ exercice: 2026 });
  assert.equal(out.ok, true);
  const november = out.data.months.find((m) => m.month === '2026-11');
  assert.equal(november.comparable, true);
  assert.equal(november.over, false);
  assert.equal('asOf' in november, false, 'no « as it stood » flag any more');
  assert.equal(november.total.previous.net, 400);
  assert.equal(out.data.ranking.exercises.every((g) => !g.change || !('asOf' in g.change)), true);
});

test('rule 10 — the synthesis keeps its months-over comparison (asItStood), the dashboard does not', () => {
  const args = { window: { kind: 'month', from: '2026-10-01', to: '2026-10-31' }, coverage: '2024-12', today: '2026-10-18', trackingStart: '2026-06-01' }; // date-literal-ok
  const dash = comparisonWindow(args);
  assert.equal(dash.status.comparable, true);
  assert.notEqual(dash.status.reason, 'notYetKnown');
  const synth = comparisonWindow({ ...args, asItStood: true });
  assert.equal(synth.status.comparable, false);
  assert.equal(synth.status.reason, 'notYetKnown');
  assert.equal(synth.status.comparableFrom, '2026-11-01');
  assert.match(synth.status.notice, /une fois le premier mois terminé/);
  const year = comparisonWindow({ ...args, window: { kind: 'fy', from: '2026-01-01', to: '2026-12-31' }, asItStood: true });
  assert.equal(year.status.months, 9);
  assert.match(year.status.notice, /un mois en cours se compare une fois terminé/);
});

test('rule 10 — dashboard.lastYearRange(asItStood) is the synthesis\'s clamped reading', () => {
  const { dashboard } = setup();
  const win = { kind: 'fy', from: '2025-01-01', to: '2025-12-31' };
  const read = (asItStood) => dashboard.lastYearRange({ window: win, today: '2025-11-15', asItStood }); // date-literal-ok: a year is not yet reached since the tracking start
  assert.equal(read(false).range.months, 1, 'the dashboard compares December 2025 with December 2024');
  assert.equal(read(true).range, null, 'the synthesis waits for that month to be over');
  assert.equal(read(true).status.reason, 'notYetKnown');
});
