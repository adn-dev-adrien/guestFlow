const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-channels-and-stays.md §3.1 rules 1-5 — every change figure compares the months of the window up
// to and including the current one, whole on both sides; the figures and the charts keep the whole window. Pure for
// the span and the notice, then through the dashboard for the figures. The clock is pinned for the whole file on a day
// in the middle of exercise 2026, so that months to come exist.
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 18, 11) });
const { freshDb, insert } = require('./financeDashboardFixture');
const { comparisonWindow } = require('../domains/finance/utils/financeComparison');

const FY = { kind: 'fy', from: '2026-01-01', to: '2026-12-31' };
const TODAY = '2026-10-18'; // date-literal-ok: the pinned clock
const status = (args) => comparisonWindow({ window: FY, coverage: '2024-01', today: TODAY, trackingStart: null, ...args }).status;

test('rule 1 — the span stops at the end of the current month, the whole month included', () => {
  const s = status({});
  assert.equal(s.comparable, true);
  assert.deepEqual(s.span, { from: '2026-01-01', to: '2026-10-31' });
  assert.deepEqual(s.previous, { from: '2025-01-01', to: '2025-10-31' });
  assert.equal(s.months, 10);
  assert.equal(s.totalMonths, 12);
});

test('rule 1 — a window entirely past compares whole; one ending within the current month is unchanged', () => {
  const past = status({ window: { from: '2025-01-01', to: '2025-12-31' } });
  assert.deepEqual(past.span, { from: '2025-01-01', to: '2025-12-31' });
  assert.equal(past.notice, null);
  const month = status({ window: { kind: 'month', from: '2026-10-01', to: '2026-10-31' } });
  assert.deepEqual(month.span, { from: '2026-10-01', to: '2026-10-31' });
  assert.equal(month.notice, null);
});

test('rule 1 — a window entirely to come has no comparison: notStarted', () => {
  const s = status({ window: { from: '2026-11-01', to: '2026-12-31' } });
  assert.equal(s.comparable, false);
  assert.equal(s.reason, 'notStarted');
  assert.equal(s.span, null);
  const next = status({ window: { from: '2027-01-01', to: '2027-12-31' } });
  assert.equal(next.reason, 'notStarted');
});

test('rule 1 — the coverage start still clamps the span', () => {
  const s = status({ coverage: '2025-05' });
  assert.deepEqual(s.span, { from: '2026-05-01', to: '2026-10-31' });
  assert.equal(s.months, 6);
  assert.equal(s.complete, false);
});

test('rule 4 — the notice names the span: one month, several, with the coverage; none when nothing is left out', () => {
  assert.equal(status({}).notice, "Comparé à l'an dernier de janvier à octobre, mois en cours compris.");
  assert.equal(status({ window: { from: '2026-10-01', to: '2026-12-31' } }).notice, "Comparé à l'an dernier sur le mois d'octobre, mois en cours compris.");
  assert.equal(status({ window: { from: '2026-08-01', to: '2026-12-31' } }).notice, "Comparé à l'an dernier d'août à octobre, mois en cours compris.");
  assert.equal(status({ window: { from: '2026-03-01', to: '2026-12-31' } }).notice, "Comparé à l'an dernier de mars à octobre, mois en cours compris.");
  assert.equal(status({ coverage: '2025-05' }).notice, "Comparé à l'an dernier de mai à octobre, mois en cours compris, les données commençant en mai 2025.");
  assert.doesNotMatch(status({}).notice, /mois à venir ne comptent/);
  assert.equal(status({ window: { from: '2026-01-01', to: '2026-09-30' } }).notice, null);
});

test('rule 5 — the accounting synthesis keeps its former reading (asItStood)', () => {
  const synth = comparisonWindow({ window: FY, coverage: '2024-12', today: TODAY, trackingStart: '2026-06-01', asItStood: true }).status;
  assert.equal(synth.months, 9, 'only the months over');
  assert.match(synth.notice, /un mois en cours se compare une fois terminé/);
  assert.equal(synth.comparable, true);
  const known = comparisonWindow({ window: FY, coverage: '2024-01', today: TODAY, trackingStart: '2024-01-03', asItStood: true }).status;
  assert.equal(known.months, 12, 'as it stood a year ago, the whole window compares: no clamp to the current month');
  assert.equal(known.notice, null);
});

const IMPORT_DAY = '2024-12-02 10:00:00'; // date-literal-ok: rows written straight to the table, clock pinned

function setup() {
  const env = freshDb({ properties: ['Gite'] });
  let id = 9000;
  const stay = (startDate, endDate, balanceAmount, extra = {}) => insert(env.db, {
    id: (id += 1), propertyId: 1, startDate, endDate, balanceAmount, balancePaid: 1, balancePaidDate: endDate, createdAt: IMPORT_DAY, ...extra,
  });
  stay('2024-12-10', '2024-12-12', 50);
  // Last year: October (the current month) and December (to come).
  stay('2025-10-10', '2025-10-14', 300);
  stay('2025-10-28', '2025-10-30', 100);
  stay('2025-12-10', '2025-12-12', 200);
  // This year: March (over), the end of October (booked, still to come), and December (booked).
  stay('2026-03-10', '2026-03-12', 150);
  stay('2026-10-25', '2026-10-27', 80, { balancePaid: 0, balancePaidDate: null, createdAt: '2026-10-01 10:00:00' }); // date-literal-ok
  stay('2026-12-20', '2026-12-23', 250, { balancePaid: 0, balancePaidDate: null, createdAt: '2026-10-02 10:00:00' }); // date-literal-ok
  return env;
}

test('rules 1-3 — the dashboard: badge and metrics on the months done, the hero and the curve on the whole window', () => {
  const { dashboard } = setup();
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.equal(d.hero.revenue, 480, 'the hero keeps the whole window');
  assert.equal(d.hero.yoy.current, 230, 'March + the booked end of October; December is left out');
  assert.equal(d.hero.yoy.previous, 400, 'October 2025 final, both stays');
  assert.equal(d.comparison.span.to, '2026-10-31');
  assert.equal(d.comparison.notice, "Comparé à l'an dernier de janvier à octobre, mois en cours compris. « Encaissé » se compare à la même date.");
  const cumulative = d.hero.cumulative;
  assert.equal(cumulative[cumulative.length - 1].previous, 600, 'the curve keeps last year whole');
  const december = d.revenueMonths.find((m) => m.month === '2026-12');
  assert.equal(december.previous, 200, 'a month to come keeps last year\'s value in the chart');
});

test('rule 2 — « Encaissé » of last year is what was received by the same day', () => {
  const { dashboard } = setup();
  const m = dashboard.getDashboard({ fiscalYear: 2026 }).data.comparison.metrics.collected;
  assert.equal(m.previous, 300, 'the stay paid on 30 October 2025 and December are left out');
});

test('rule 1 — a window to come answers notStarted and compares nothing', () => {
  const { dashboard } = setup();
  const d = dashboard.getDashboard({ fiscalYear: 2026, period: 'custom', from: '2026-11-05', to: '2026-12-31' }).data; // date-literal-ok: the pinned clock
  assert.equal(d.comparison.comparable, false);
  assert.equal(d.comparison.reason, 'notStarted');
  assert.equal(d.hero.yoy, null);
});
