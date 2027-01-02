// specs/planning/mobile-dashboard-exercise-cash.md rules 21-22 — last year's money received, a year later, on the cash projection.
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 5, 11) });
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { buildCashProjection } = require('../domains/finance/utils/cashProjection');
const { pinnedDashboard, LONG_AGO } = require('./financeComparisonFixture');
const { insert } = require('./financeDashboardFixture');

const exercise = { from: '2026-01-01', to: '2026-12-31' };
const build = (previous, over = {}) => buildCashProjection({
  received: [], expected: [], exercise, window: exercise, today: '2026-06-15', previous, ...over,
});
const at = (p, date) => p.daily.find((d) => d.date === date);
const month = (p, key) => p.months.find((m) => m.key === key);
const last = (p) => p.daily[p.daily.length - 1];

test('last year is merged into the daily series, with its change up to today only', () => {
  const p = build(
    { from: '2026-01-01', received: [{ date: '2026-02-01', amount: 100 }, { date: '2026-09-01', amount: 50 }] },
    { received: [{ date: '2026-03-01', amount: 150 }] },
  );
  assert.deepEqual([at(p, '2026-02-01').previous, at(p, '2026-02-01').previousChange], [100, -100]);
  assert.deepEqual([at(p, '2026-03-01').previous, at(p, '2026-03-01').previousChange], [100, 50]);
  assert.equal(at(p, '2026-06-16').previousChange, null, 'a date after today has its own point, without change');
  assert.deepEqual([at(p, '2026-09-01').previous, at(p, '2026-09-01').previousChange], [150, null]);
  assert.deepEqual([month(p, '2026-02').previous, month(p, '2026-03').previous, month(p, '2026-09').previous], [100, 0, 50]);
});

test('a line starting after the exercise\'s first day: nothing before it, earlier receipts counted on it', () => {
  const p = build({ from: '2026-05-01', received: [{ date: '2026-03-10', amount: 80 }] }, { received: [{ date: '2026-05-10', amount: 200 }] });
  assert.equal(at(p, '2026-01-01').previous, null);
  assert.equal(at(p, '2026-05-01').previous, 80);
  assert.ok(p.daily.every((d) => d.previousChange === null), 'twelve months are never compared with a partly known year');
  assert.deepEqual([month(p, '2026-04').previous, month(p, '2026-05').previous], [null, 80]);
});

test('a receipt dated after the exercise counts on its last day, and « après » has no last year', () => {
  const p = build({ from: '2026-01-01', received: [{ date: '2027-01-05', amount: 60 }] }, { expected: [{ date: '2027-01-08', amount: 10 }] });
  assert.equal(at(p, '2026-12-31').previous, 60);
  assert.deepEqual([month(p, '2026-12').previous, month(p, 'after').previous], [60, null]);
});

test('last year at 0 has no change; without last year everything is null', () => {
  const zero = build({ from: '2026-01-01', received: [] }, { received: [{ date: '2026-03-01', amount: 10 }] });
  assert.deepEqual([at(zero, '2026-03-01').previous, at(zero, '2026-03-01').previousChange], [0, null]);
  const none = build(null, { received: [{ date: '2026-03-01', amount: 10 }] });
  assert.ok(none.daily.every((d) => d.previous === null && d.previousChange === null));
  assert.ok(none.months.every((m) => m.previous === null));
});

const line = (data) => data.cashProjection.daily.filter((d) => d.previous != null);
const stay2023 = (db, over) => insert(db, { id: 100, createdAt: LONG_AGO, balancePaid: 1, propertyId: 1, ...over });

test('a year window: the line ends on what last year collected', () => {
  const { dashboard } = pinnedDashboard();
  const d = dashboard.getDashboard({ fiscalYear: 2024 }).data;
  assert.equal(line(d)[0].date, '2024-05-01');
  assert.equal(last(d.cashProjection).previous, dashboard.getDashboard({ fiscalYear: 2023 }).data.tiles.collected.amount);
  assert.equal(at(d.cashProjection, '2024-07-15').previous, 700);
});

test('a month window places a deposit paid before that month on its real date', () => {
  const { db, dashboard } = pinnedDashboard();
  stay2023(db, {
    startDate: '2023-07-20', endDate: '2023-07-22', // date-literal-ok
    depositAmount: 100, depositPaid: 1, depositPaidDate: '2023-06-10', balanceAmount: 50, balancePaidDate: '2023-07-22', // date-literal-ok
  });
  const d = dashboard.getDashboard({ fiscalYear: 2024, period: 'month', month: '2024-07' }).data;
  assert.equal(at(d.cashProjection, '2024-06-10').previous, 100);
  assert.equal(last(d.cashProjection).previous, 650);
});

test('a logement filter keeps its own last year, from its own coverage', () => {
  const { dashboard } = pinnedDashboard();
  const d = dashboard.getDashboard({ fiscalYear: 2024, propertyId: 2 }).data;
  assert.equal(line(d)[0].date, '2024-08-01');
  assert.equal(last(d.cashProjection).previous, 300);
});

test('« Tout le domaine » adds the plugins\' entries of last year', (t) => {
  t.after(() => registry.reset());
  const { dashboard } = pinnedDashboard();
  const entries = [{ date: '2023-08-10', revenue: 120, revenueHt: 0, internalCash: 0, collected: 120, toCollect: 0, ref: '/passages/7', label: 'Bain', nature: 'Séance de bain' }]; // date-literal-ok
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('fake-bath', { db: {} }).financeActivity(({ from, to }) => [{
    key: 'bath-1', name: 'Bain nordique', order: 10, entries: entries.filter((e) => e.date >= from && e.date <= to), measure: null, caption: '',
  }]);
  const d = dashboard.getDashboard({ fiscalYear: 2024 }).data;
  assert.equal(last(d.cashProjection).previous, 1120);
});

test('29 February of last year lands on the 28th', () => {
  const { db, dashboard } = pinnedDashboard();
  stay2023(db, { startDate: '2024-02-27', endDate: '2024-02-29', balanceAmount: 90, balancePaidDate: '2024-02-29' }); // date-literal-ok
  const d = dashboard.getDashboard({ fiscalYear: 2025 }).data;
  assert.ok(at(d.cashProjection, '2025-02-28'));
  assert.equal(at(d.cashProjection, '2025-02-28').previous - at(d.cashProjection, '2025-01-01').previous >= 90, true);
});
