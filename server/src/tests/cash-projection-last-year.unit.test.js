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
  received: [], expected: [], exercise, window: exercise, today: '2026-06-15',
  previous: previous && { to: exercise.to, since: null, ...previous }, ...over,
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
  const p = build(
    { from: '2026-05-01', since: '2025-05', received: [{ date: '2026-03-10', amount: 80 }], compared: [{ date: '2026-04-02', amount: 20 }, { date: '2026-05-10', amount: 100 }] },
    { received: [{ date: '2026-02-10', amount: 900 }, { date: '2026-04-02', amount: 20 }, { date: '2026-05-10', amount: 100 }] },
  );
  assert.equal(at(p, '2026-01-01').previous, null);
  assert.equal(at(p, '2026-05-01').previous, 80);
  assert.deepEqual([at(p, '2026-05-10').previousChange, at(p, '2026-05-10').compared], [50, 120], 'this year over the same months, never its 1 020 since January');
  assert.deepEqual([at(p, '2026-05-01').previousChange, at(p, '2026-05-01').compared], [-75, 20]);
  assert.deepEqual([at(p, '2026-06-16').previousChange, at(p, '2026-06-16').compared, at(p, '2026-04-02').compared], [null, null, null]);
  assert.equal(p.previousSince, 'mai 2025');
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

test('the change compares what was received, never what is late or due today', () => {
  const p = build(
    { from: '2026-01-01', received: [{ date: '2026-02-01', amount: 100 }] },
    { received: [{ date: '2026-03-01', amount: 150 }], expected: [{ date: '2026-05-01', amount: 50, late: true }] },
  );
  assert.deepEqual([at(p, '2026-06-15').cumulative, at(p, '2026-06-15').previousChange], [200, 50]);
});

test('last year still running: its line stops on today\'s date, a year later', () => {
  const p = build({ from: '2026-01-01', to: '2026-04-10', received: [{ date: '2026-02-01', amount: 100 }] });
  assert.deepEqual([at(p, '2026-04-10').previous, at(p, '2026-04-11').previous, last(p).previous], [100, null, null]);
  assert.deepEqual([month(p, '2026-04').previous, month(p, '2026-05').previous], [0, null]);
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

test('the current exercise: last year is whole, the months still to come included', () => {
  const { db, dashboard } = pinnedDashboard();
  stay2023(db, { startDate: '2025-12-08', endDate: '2025-12-10', balanceAmount: 90, balancePaidDate: '2025-12-10' }); // date-literal-ok
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.equal(at(d.cashProjection, '2026-12-10').previous, 390);
  assert.deepEqual([last(d.cashProjection).previous, last(d.cashProjection).previousChange, d.cashProjection.previousSince], [390, null, null]);
});

test('the next exercise: this one is not over, its line stops on today\'s date a year later', () => {
  const { db, dashboard } = pinnedDashboard();
  stay2023(db, { startDate: '2026-06-08', endDate: '2026-06-10', balanceAmount: 90, balancePaidDate: '2026-06-10' }); // date-literal-ok
  stay2023(db, { id: 101, startDate: '2027-06-08', endDate: '2027-06-10', balancePaid: 0, balanceAmount: 90 }); // date-literal-ok
  const d = dashboard.getDashboard({ fiscalYear: 2027 }).data;
  assert.equal(line(d).at(-1).date, `2027${d.cashProjection.today.slice(4)}`);
  assert.deepEqual([line(d).at(-1).previous, last(d.cashProjection).previous], [90, null]);
});

test('the change follows the page\'s window: a month known in both years is compared whole, a partly known year on the months it has, like the « Encaissé » tile', () => {
  const { dashboard } = pinnedDashboard();
  const july = dashboard.getDashboard({ fiscalYear: 2024, period: 'month', month: '2024-07' }).data.cashProjection;
  assert.deepEqual([july.previousSince, last(july).previous, last(july).previousChange, last(july).compared], [null, 500, 40, null]);
  const { db, dashboard: early } = pinnedDashboard();
  stay2023(db, { startDate: '2024-03-10', endDate: '2024-03-12', balanceAmount: 5000, balancePaidDate: '2024-03-12' }); // date-literal-ok
  const { cashProjection: year, comparison: { metrics: { collected } } } = early.getDashboard({ fiscalYear: 2024 }).data;
  assert.equal(year.previousSince, 'mai 2023');
  assert.ok(last(year).receivedCumulative > 5000 && last(year).compared < 5000, 'March has no last year');
  assert.deepEqual([last(year).compared, last(year).previous, last(year).previousChange], [collected.current, collected.previous, collected.change]);
});

test('a window after the exercise, last year known from later than its end: no line', () => {
  const { dashboard } = pinnedDashboard();
  const d = dashboard.getDashboard({ fiscalYear: 2023, period: 'custom', from: '2024-05-01', to: '2024-12-31' }).data;
  assert.equal(line(d).length, 0);
  assert.ok(d.cashProjection.daily.every((p) => p.x <= d.cashProjection.xMax));
});
