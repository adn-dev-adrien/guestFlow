const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-channels-and-stays.md §3.5 rules 13, 14 and 16 — the « Séjours » and « Panier moyen » measures of
// « Canaux et séjours »: a stay counts once, in the month and the exercise of its arrival, its nights and amount still
// spread; the basket is the amount at arrival over the stays at arrival; no « Autres » group; every change reads the months up
// to the current one and a month to come carries none.
const { setup, insert, month, cell, Y } = require('./platformMonthlyFixture');
const { buildPlatformMonthly, spreadStay } = require('../domains/finance/utils/platformMonthly');

const AIRBNB = 'platform:airbnb';
const airbnb = (env, extra) => insert(env.db, { platform: 'Airbnb', createdAt: `${Y - 1}-12-01 10:00:00`, ...extra });

test('rule 13 — a stay counts once, in the month of its arrival, while its nights and amount spread', () => {
  const parts = spreadStay({ id: 1, propertyId: 1, startDate: '2026-01-30', endDate: '2026-02-03', net: 400, commission: 0, channel: { key: 'x', label: 'X' } }); // date-literal-ok: pure spreading
  assert.deepEqual(parts.map((p) => [p.month, p.nights, p.stays, p.arrivalNet]).sort(), [['2026-01', 2, 1, 40000], ['2026-02', 2, 0, 0]]);
  const same = spreadStay({ id: 2, propertyId: 1, startDate: '2026-03-31', endDate: '2026-03-31', net: 80, commission: 0, channel: { key: 'x', label: 'X' } }); // date-literal-ok: pure spreading
  assert.deepEqual(same.map((p) => [p.month, p.stays, p.arrivalNet]), [['2026-03', 1, 8000]]);
});

test('rule 13 — through the page: stays at arrival, a channel with nights and no stay in a month', () => {
  const env = setup();
  airbnb(env, { startDate: `${Y}-01-30`, endDate: `${Y}-02-03`, balanceAmount: 400 });
  const data = env.read();
  assert.equal(cell(data, `${Y}-01`, AIRBNB).stays, 1);
  assert.equal(cell(data, `${Y}-02`, AIRBNB).stays, 0);
  assert.ok(cell(data, `${Y}-02`, AIRBNB).nights > 0, 'nights in February, its stay arrived in January');
  assert.equal(cell(data, `${Y}-02`, AIRBNB).basket, null, 'no stay, no basket');
  assert.equal(cell(data, `${Y}-01`, AIRBNB).basket, 400, 'the whole amount of the stay, at arrival');
  assert.equal(month(data, `${Y}-01`).total.stays, 1);
});

test('rule 13 — a stay across two exercises counts in the exercise of its arrival', () => {
  const env = setup();
  airbnb(env, { startDate: `${Y}-12-30`, endDate: `${Y + 1}-01-03`, balanceAmount: 400 });
  const now = env.read().ranking.exercises.find((g) => g.key === Y);
  const next = env.read({ exercice: Y + 1 }).ranking.exercises.find((g) => g.key === Y + 1);
  assert.equal(now.total.stays, 1);
  assert.equal(next.total.stays, 0);
  assert.ok(next.total.nights > 0, 'the nights of January are next exercise\'s');
});

test('rule 13 — the basket is the amount at arrival over the stays at arrival', () => {
  const env = setup();
  airbnb(env, { startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, balanceAmount: 100 });
  airbnb(env, { startDate: `${Y}-05-20`, endDate: `${Y}-05-23`, balanceAmount: 300 });
  const data = env.read();
  const c = cell(data, `${Y}-05`, AIRBNB);
  assert.deepEqual([c.stays, c.basket, c.net], [2, 200, 400]);
  const ranking = data.ranking.exercises.find((g) => g.key === Y);
  assert.deepEqual(ranking.rows.basket.slice(0, 1).map((r) => [r.label, r.basket, r.share]), [['Airbnb', 200, null]], 'an average has no share');
  assert.deepEqual(ranking.rows.stays.slice(0, 1).map((r) => [r.label, r.stays]), [['Airbnb', 2]]);
  assert.equal(ranking.total.basket, 200);
});

test('rule 14 — every channel is listed one by one: no « Autres » group', () => {
  const env = setup();
  ['Airbnb', 'Booking', 'GitesDeFrance', 'Abracadaroom', 'Abritel', 'GreenGo', 'Pitchup'].forEach((platform, i) => {
    insert(env.db, { platform, startDate: `${Y}-06-${10 + i}`, endDate: `${Y}-06-${12 + i}`, createdAt: `${Y - 1}-12-01 10:00:00`, balanceAmount: 100 + i });
  });
  const data = env.read();
  assert.ok(data.channels.length >= 7);
  assert.ok(data.channels.every((c) => c.label !== 'Autres'));
  assert.ok(data.ranking.exercises[0].rows.stays.every((r) => r.label !== 'Autres'));
});

// A pure read of the span: the current month is pinned by `today`, nothing else is read.
function build(today) {
  const exercise = { key: 2026, label: '2026', from: '2026-01-01', to: '2026-12-31', isCurrent: true }; // date-literal-ok: inputs of a pure function
  const stay = (id, startDate, endDate, net) => ({ id, propertyId: 1, startDate, endDate, net, commission: 0, channel: { key: 'platform:airbnb', label: 'Airbnb' } }); // date-literal-ok: inputs
  const stays = [
    stay(1, '2025-03-10', '2025-03-12', 100), stay(2, '2025-11-10', '2025-11-12', 200), // date-literal-ok: inputs
    stay(3, '2026-03-10', '2026-03-12', 300), stay(4, '2026-11-10', '2026-11-12', 500), // date-literal-ok: inputs
  ];
  return buildPlatformMonthly({
    exercise, previousExercise: { key: 2025, label: '2025' }, // date-literal-ok: inputs
    history: [{ ...exercise, previousLabel: '2025' }, { key: 2025, label: '2025', from: '2025-01-01', to: '2025-12-31', isCurrent: false, previousLabel: '2024' }], // date-literal-ok: inputs
    options: [], stays, coverage: '2025-01', today, shown: 2, notice: null,
  });
}

test('rule 1 — a month to come keeps last year\'s value and carries no change; the ranking reads the months up to the current one', () => {
  const data = build('2026-05-15'); // date-literal-ok: the pinned current month
  const march = data.months.find((m) => m.month === '2026-03'); // date-literal-ok
  const november = data.months.find((m) => m.month === '2026-11'); // date-literal-ok
  assert.equal(march.cells['platform:airbnb'].change.net.change, 200);
  assert.equal(november.cells['platform:airbnb'].previous.net, 200, 'last year\'s value stays');
  assert.equal(november.cells['platform:airbnb'].change, null);
  assert.equal(november.total.change, null);
  const group = data.ranking.exercises[0];
  assert.deepEqual(group.change, { nights: 0, net: 200, stays: 0, basket: 200 }, 'January-May only: March against March');
  assert.deepEqual(data.comparison.span, { from: '2026-01-01', to: '2026-05-31' }); // date-literal-ok
  assert.equal(data.comparison.notice, "Comparé à l'an dernier de janvier à mai, mois en cours compris.");
});

test('rule 1 — the current month counts whole; a window to come has no change', () => {
  const inNovember = build('2026-11-02'); // date-literal-ok
  assert.equal(inNovember.ranking.exercises[0].change.net, 166.7, 'March and November, whole: (300 + 500) against (100 + 200)');
  const before = build('2025-06-01'); // date-literal-ok
  assert.equal(before.comparison.reason, 'notStarted');
  assert.equal(before.ranking.exercises[0].change, null);
  assert.ok(before.months.every((m) => m.cells['platform:airbnb'].change === null));
});
