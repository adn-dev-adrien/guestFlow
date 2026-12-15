const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/platform-monthly-nights-and-revenue.md rules 8-12 — the previous exercise, month for month; comparable only from
// the coverage start; a month not over read as it stood a year ago; the change and its trend; the notice.
const {
  setup, insert, month, cell, Y, THIS_YEAR, TODAY,
} = require('./platformMonthlyFixture');
const { addDays } = require('../domains/finance/utils/financeOccupancy');

const AIRBNB = 'platform:airbnb';
const airbnb = (env, r) => insert(env.db, { platform: 'Airbnb', createdAt: `${Y - 2}-06-01 10:00:00`, ...r });

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 8 — the comparison is the exercise just before, July against July', () => {
  const env = setup();
  airbnb(env, { startDate: `${Y}-07-10`, endDate: `${Y}-07-13`, balanceAmount: 300 });
  airbnb(env, { startDate: `${Y - 1}-07-10`, endDate: `${Y - 1}-07-12`, balanceAmount: 150 });
  airbnb(env, { startDate: `${Y - 2}-07-10`, endDate: `${Y - 2}-07-20`, balanceAmount: 9000 });
  const data = env.read();
  assert.equal(data.previousExercise.key, Y - 1);
  const c = cell(data, `${Y}-07`, AIRBNB);
  assert.equal(c.previous.nights, 2);
  assert.equal(c.previous.net, 150);
  assert.equal(c.nights, 3);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 9 — a month whose twin is before the coverage start has previous null, never 0', () => {
  const env = setup({ imported: false });
  airbnb(env, { startDate: `${Y - 1}-07-10`, endDate: `${Y - 1}-07-12`, balanceAmount: 150 });
  airbnb(env, { startDate: `${Y}-03-10`, endDate: `${Y}-03-12`, balanceAmount: 100 });
  airbnb(env, { startDate: `${Y}-07-10`, endDate: `${Y}-07-12`, balanceAmount: 200 });
  const data = env.read();
  // The history starts in July Y - 1: July Y is the first comparable month.
  assert.equal(month(data, `${Y}-03`).comparable, false);
  assert.equal(cell(data, `${Y}-03`, AIRBNB).previous, null);
  assert.equal(cell(data, `${Y}-03`, AIRBNB).change, null);
  assert.equal(month(data, `${Y}-03`).total.previous, null);
  assert.equal(month(data, `${Y}-07`).comparable, true);
  assert.equal(cell(data, `${Y}-07`, AIRBNB).previous.nights, 2);
  assert.equal(data.comparable, true);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 10 — a month not yet over is compared with last year, final', () => {
  const env = setup();
  const ym = TODAY.slice(0, 7);
  const twin = `${THIS_YEAR - 1}${ym.slice(4)}`;
  airbnb(env, { startDate: `${ym}-02`, endDate: `${ym}-04`, balanceAmount: 100, createdAt: `${THIS_YEAR - 1}-01-01 10:00:00` });
  // Last year's twin month: one stay known a year ago, one entered since (a year after today − 1 year).
  airbnb(env, { startDate: `${twin}-02`, endDate: `${twin}-04`, balanceAmount: 100 });
  airbnb(env, { startDate: `${twin}-10`, endDate: `${twin}-12`, balanceAmount: 100, createdAt: `${addDays(TODAY, -5)} 10:00:00` });
  const now = env.read({ exercice: THIS_YEAR });
  const c = cell(now, ym, AIRBNB);
  assert.equal(month(now, ym).over, false);
  // specs/accounting/finance-last-year-whole-exercise.md rule 1 — last year's twin is read final: both its stays count, no « as it stood » flag.
  assert.equal('asOf' in month(now, ym), false);
  assert.equal(c.previous.nights, 4);
  assert.equal(c.previous.net, 200);
  const past = env.read({ exercice: THIS_YEAR - 1 });
  assert.equal(cell(past, twin, AIRBNB).nights, 4);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 11 — the change is a percent with its trend, null when the previous is missing or 0', () => {
  const env = setup();
  airbnb(env, { startDate: `${Y}-05-01`, endDate: `${Y}-05-04`, balanceAmount: 300 });
  airbnb(env, { startDate: `${Y - 1}-05-01`, endDate: `${Y - 1}-05-03`, balanceAmount: 200 });
  airbnb(env, { startDate: `${Y}-06-01`, endDate: `${Y}-06-03`, balanceAmount: 100 });
  airbnb(env, { startDate: `${Y - 1}-06-01`, endDate: `${Y - 1}-06-03`, balanceAmount: 100 });
  airbnb(env, { startDate: `${Y}-08-01`, endDate: `${Y}-08-03`, balanceAmount: 80 });
  airbnb(env, { startDate: `${Y - 1}-09-01`, endDate: `${Y - 1}-09-03`, balanceAmount: 80 });
  const data = env.read();
  assert.deepEqual(cell(data, `${Y}-05`, AIRBNB).change.nights, { previous: 2, change: 50, trend: 'up' });
  assert.deepEqual(cell(data, `${Y}-05`, AIRBNB).change.net, { previous: 200, change: 50, trend: 'up' });
  assert.equal(cell(data, `${Y}-06`, AIRBNB).change.net.trend, 'stable');
  assert.equal(cell(data, `${Y}-09`, AIRBNB).change.nights.trend, 'down');
  assert.equal(cell(data, `${Y}-09`, AIRBNB).change.nights.change, -100);
  // Nothing sold last August: the previous is 0, the change is unknown, never infinite.
  assert.deepEqual(cell(data, `${Y}-08`, AIRBNB).change.nights, { previous: 0, change: null, trend: null });
  assert.equal(month(data, `${Y}-05`).total.change.net.change, 50);
  assert.equal(data.totals.all.change.net.previous, 200 + 100 + 0 + 80 + 0);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 12 — no comparable month: comparable false and the dashboard notice', () => {
  const env = setup({ imported: false });
  airbnb(env, { startDate: `${Y}-03-10`, endDate: `${Y}-03-12`, balanceAmount: 100 });
  const data = env.read();
  assert.equal(data.comparable, false);
  assert.equal(data.comparison.notice, `Historique depuis mars ${Y} : pas encore d'an dernier à comparer.`);
  assert.ok(data.months.every((m) => m.total.previous === null));
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 12 — a comparable exercise carries no notice', () => {
  const env = setup();
  airbnb(env, { startDate: `${Y}-03-10`, endDate: `${Y}-03-12`, balanceAmount: 100 });
  assert.equal(env.read().comparison.notice, null);
});
