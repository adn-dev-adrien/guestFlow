const test = require('node:test');
const assert = require('node:assert/strict');

// The fixture's « today » is pinned (server-test-isolation rule 25): the premises below hold on one calendar, whatever the real month.
test.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-15T12:00:00') });

// specs/accounting/platform-monthly-nights-and-revenue.md rules 16, 16b, 18, 19 — the ranking grouped by exercise with shares that
// make 100 and their change in points, the year view, and what a table cell and its detail carry.
const {
  setup, insert, month, cell, Y, THIS_YEAR, TODAY,
} = require('./platformMonthlyFixture');

const AIRBNB = 'platform:airbnb';
const BOOKING = 'platform:booking';
// One logement per platform: two stays on the same night of a logement are one night sold.
const PROPERTY = { Airbnb: 1, direct: 2, Booking: 3, Greengo: 1, Pitchup: 2 };
const add = (env, platform, year, ym, nights, balanceAmount, extra = {}) => insert(env.db, {
  platform,
  propertyId: PROPERTY[platform],
  startDate: `${year}-${ym}-10`,
  endDate: `${year}-${ym}-${String(10 + nights).padStart(2, '0')}`,
  createdAt: `${year - 1}-06-01 10:00:00`,
  balanceAmount,
  ...extra,
});
const group = (data, key) => data.ranking.exercises.find((g) => g.key === key);
const total = (rows, k) => rows.reduce((n, r) => n + r[k], 0);

function history() {
  const env = setup();
  add(env, 'Airbnb', Y - 1, '05', 2, 200);
  add(env, 'direct', Y - 1, '05', 2, 200);
  add(env, 'Booking', Y - 1, '06', 1, 100);
  add(env, 'Airbnb', Y, '05', 3, 600);
  add(env, 'direct', Y, '05', 1, 100);
  return env;
}

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — groups by exercise, platforms ranked inside, shares add up to exactly 100, change in points', () => {
  const data = history().read();
  assert.deepEqual(data.ranking.exercises.map((g) => g.key), [Y, Y - 1]);
  const now = group(data, Y);
  assert.deepEqual(now.rows.nights.map((r) => [r.rank, r.label, r.nights, r.share, r.shareChange]), [[1, 'Airbnb', 3, 75, 35], [2, 'Direct', 1, 25, -15]]);
  assert.deepEqual(now.rows.net.map((r) => [r.label, r.net, r.share, r.shareChange]), [['Airbnb', 600, 86, 46], ['Direct', 100, 14, -26]]);
  // specs/accounting/finance-channels-and-stays.md rules 13 and 16 — the two new measures ride along.
  assert.deepEqual(now.total, { nights: 4, net: 700, stays: 2, basket: 350 });
  const before = group(data, Y - 1);
  assert.deepEqual(before.rows.net.map((r) => [r.label, r.share]), [['Airbnb', 40], ['Direct', 40], ['Booking', 20]]);
  data.ranking.exercises.forEach((g) => ['nights', 'net'].forEach((m) => assert.equal(total(g.rows[m], 'share'), 100)));
  assert.equal(now.current, false);
  assert.equal(now.previousLabel, before.label);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — shares are largest remainder, 34 / 33 / 33', () => {
  const env = setup();
  add(env, 'Airbnb', Y, '05', 1, 100);
  add(env, 'Greengo', Y, '05', 1, 100);
  add(env, 'Pitchup', Y, '05', 1, 100);
  const rows = group(env.read({ rang: '1' }), Y).rows.net;
  assert.deepEqual(rows.map((r) => r.share).sort(), [33, 33, 34]);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — « 1 · 2 · Tous »: one exercise, two by default, every exercise down to the earliest one holding a stay', () => {
  const env = history();
  assert.deepEqual(env.read({ rang: '1' }).ranking.exercises.map((g) => g.key), [Y]);
  assert.deepEqual(env.read({ rang: '2' }).ranking.exercises.map((g) => g.key), [Y, Y - 1]);
  const all = env.read({ rang: 'all' }).ranking.exercises;
  assert.deepEqual(all.map((g) => g.key), [Y, Y - 1, Y - 2]);
  // The oldest exercise has nothing before it to gain or lose ground against.
  assert.ok(all[2].rows.nights.every((r) => r.shareChange === null));
  assert.equal(env.model.getPlatformsMonthly({ exercice: Y, rang: '5' }).ok, false);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — the group change reads last year final, for the current exercise as for a past one', () => {
  const env = history();
  const ym = TODAY.slice(0, 7);
  add(env, 'Airbnb', THIS_YEAR - 1, ym.slice(5), 2, 100);
  insert(env.db, {
    platform: 'Airbnb', startDate: `${ym}-10`, endDate: `${ym}-13`, createdAt: `${THIS_YEAR - 1}-01-01 10:00:00`, balanceAmount: 300,
  });
  const data = env.read({ exercice: THIS_YEAR });
  const now = data.ranking.exercises[0];
  assert.equal(now.current, true);
  // specs/accounting/finance-last-year-whole-exercise.md rule 1 — no « as it stood » flag any more: last year is read final, and the change is pinned.
  assert.deepEqual(now.change, { nights: -50, net: -62.5, stays: -66.7, basket: 12.5 });
  assert.equal(now.previousLabel, data.ranking.exercises[1].label);
  assert.equal(typeof env.read().ranking.exercises[0].change.net, 'number');
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — without a comparable month the group has no change, not 0', () => {
  const env = setup({ imported: false });
  add(env, 'Airbnb', Y, '05', 2, 100);
  assert.equal(env.read().ranking.exercises[0].change, null);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16b — one stacked column per exercise shown, oldest first, the months not over apart', () => {
  const env = history();
  const ym = TODAY.slice(0, 7);
  insert(env.db, {
    platform: 'Airbnb', startDate: `${ym}-10`, endDate: `${ym}-12`, createdAt: `${THIS_YEAR - 1}-01-01 10:00:00`, balanceAmount: 150,
  });
  const view = env.read({ exercice: THIS_YEAR }).ranking.yearView;
  assert.deepEqual(view.map((c) => c.key), [THIS_YEAR - 1, THIS_YEAR]);
  const seg = view[1].segments[AIRBNB];
  assert.equal(seg.nights.pending + seg.nights.done, 2);
  assert.equal(seg.net.pending + seg.net.done, 150);
  assert.equal(seg.net.pending, 150);
  assert.equal(view[0].segments[AIRBNB].net.pending, 0);
  const past = env.read({ rang: '1' }).ranking.yearView;
  assert.deepEqual(past.map((c) => c.key), [Y]);
  assert.equal(past[0].segments[AIRBNB].net.done, 600);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rules 18-19 — a cell carries its share of the month and the detail it does not show, with the points against last year', () => {
  const env = setup();
  add(env, 'Airbnb', Y, '06', 2, 400, { platformCommissionAmount: 100 });
  add(env, 'direct', Y, '06', 2, 100);
  add(env, 'Airbnb', Y - 1, '06', 2, 250, { platformCommissionAmount: 50 });
  add(env, 'direct', Y - 1, '06', 2, 200);
  const data = env.read();
  const c = cell(data, `${Y}-06`, AIRBNB);
  assert.deepEqual(c.share, { nights: 50, net: 75, stays: 50 });
  assert.equal(c.gross, 400);
  assert.equal(c.commission, 100);
  assert.equal(c.commissionRate, 25);
  assert.equal(c.netPerNight, 150);
  assert.deepEqual(c.previous.share, { nights: 50, net: 50, stays: 50 });
  assert.equal(c.previous.commissionRate, 20);
  assert.deepEqual(c.change.points, { shareNights: 0, shareNet: 25, shareStays: 0, commissionRate: 5 });
  assert.equal(month(data, `${Y}-06`).total.net, 400);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 19 — a month with no sale has no share and no net per night', () => {
  const env = setup();
  add(env, 'Airbnb', Y, '06', 2, 400);
  const empty = cell(env.read(), `${Y}-02`, AIRBNB);
  assert.deepEqual(empty.share, { nights: null, net: null, stays: null });
  assert.equal(empty.netPerNight, null);
  assert.equal(empty.commissionRate, null);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — every channel keeps one colour across the monthly series and the ranking', () => {
  const env = history();
  const data = env.read({ rang: 'all' });
  const colors = new Map(data.ranking.series.map((s) => [s.key, s.color]));
  data.channels.forEach((c) => assert.equal(colors.get(c.key), c.color));
  data.ranking.exercises.forEach((g) => g.rows.net.forEach((r) => assert.equal(colors.get(r.key), r.color)));
  assert.ok(colors.has(BOOKING));
});
