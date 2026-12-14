const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-last-year-whole-exercise.md §3 — last year at its final figure on every comparable
// month (rules 1-3), the cumulative curve over the whole window with this year's `upcoming` part (rules 4-5),
// the badges over the whole window and the notice (rules 6-9), the average basket and the platforms' months.
// The clock is pinned for the whole file on a day in the middle of exercise 2026, so that months to come exist.
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 18, 11) });
const { freshDb, insert } = require('./financeDashboardFixture');
const stayProfileModel = require('../models/stayProfileModel');
const platformMonthlyModel = require('../models/platformMonthlyModel');
const { comparisonWindow } = require('../utils/financeComparison');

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

test('rule 7 — a month window ending today or later is « not over »; one that ended is not', () => {
  const cover = '2024-01';
  const ongoing = comparisonWindow({ window: { from: '2026-10-01', to: '2026-10-31' }, coverage: cover, today: '2026-10-18', trackingStart: '2024-01-03' }).status;
  assert.equal(ongoing.comparable, true, 'a window whose first month is not over compares now');
  assert.match(ongoing.notice, /^Année en cours/);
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
