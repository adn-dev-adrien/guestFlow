const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-revenue-by-stay-night.md — « Revenu par mois » by the month of the stay's nights:
// each stay's total (without tourist tax) split over its nights in proportion to the engine's price of each night.
// The clock is pinned for the whole file, on the day the figures were written against.
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 14, 11) });
const { freshDb, insert } = require('./financeDashboardFixture');
const { nightRevenueMonths } = require('../domains/finance/utils/nightRevenueMonths');
const { revenueOfNights } = require('../domains/finance/utils/bookingPace');

const TODAY = '2026-12-14';
const amountOf = (s) => Number(s.totalSejour);
const weights = (start, prices) => prices.map((price, i) => ({ date: new Date(Date.parse(`${start}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10), price }));
const crossing = { startDate: '2026-01-29', endDate: '2026-02-03', totalSejour: 720, nightWeights: weights('2026-01-29', [120, 120, 180, 180, 120]) };
const months = ['2026-01', '2026-02', '2026-03'];

test('rule 1 — a stay over two months gives each month its nights\' share at the engine\'s price', () => {
  const m = nightRevenueMonths([crossing], months, TODAY, amountOf);
  assert.equal(m.get('2026-01').revenue, 420, '3 nights: 120 + 120 + 180 of 720');
  assert.equal(m.get('2026-02').revenue, 300, '2 nights: 180 + 120 of 720');
  assert.equal(m.get('2026-03').revenue, 0);
});

test('rule 2 — weights that do not describe the stay\'s nights: even split', () => {
  const even = (w) => nightRevenueMonths([{ ...crossing, nightWeights: w }], months, TODAY, amountOf).get('2026-01').revenue;
  assert.equal(even(null), 432, 'no stored nights: 3 of 5 nights of 720');
  assert.equal(even(weights('2026-01-29', [120, 120, 180, 180])), 432, 'a night missing');
  assert.equal(even(weights('2026-01-30', [120, 120, 180, 180, 120])), 432, 'dates moved without re-pricing');
  assert.equal(even(weights('2026-01-29', [0, 0, 0, 0, 0])), 432, 'all nights at 0 €');
});

test('rule 3 — a stay without a night counts whole in the month it starts', () => {
  const m = nightRevenueMonths([{ startDate: '2026-02-10', endDate: '2026-02-10', totalSejour: 50 }], months, TODAY, amountOf);
  assert.equal(m.get('2026-02').revenue, 50);
  assert.equal(m.get('2026-01').revenue, 0);
});

test('rule 4 — each month rounded once; the months add up to the stays within a cent per month', () => {
  const stay = { startDate: '2026-01-30', endDate: '2026-02-02', totalSejour: 100, nightWeights: weights('2026-01-30', [1, 1, 1]) };
  const m = nightRevenueMonths([stay], months, TODAY, amountOf);
  assert.equal(m.get('2026-01').revenue, 66.67);
  assert.equal(m.get('2026-02').revenue, 33.33);
  assert.ok(Math.abs(m.get('2026-01').revenue + m.get('2026-02').revenue - 100) <= 0.02);
});

test('rule 5 — a cancelled stay is left out', () => {
  const m = nightRevenueMonths([{ ...crossing, cancelledOn: '2026-01-02' }], months, TODAY, amountOf);
  assert.equal(m.get('2026-01').revenue, 0);
});

test('rule 8 — nights before today are « passées », the night of today is « à venir »', () => {
  const stay = { startDate: '2026-12-12', endDate: '2026-12-17', totalSejour: 500, nightWeights: weights('2026-12-12', [100, 100, 100, 100, 100]) };
  const dec = nightRevenueMonths([stay], ['2026-12'], TODAY, amountOf).get('2026-12');
  assert.deepEqual(dec, { revenue: 500, past: 200, upcoming: 300 }, 'the 12th and 13th are past, the 14th is today');
  const jan = nightRevenueMonths([crossing], ['2026-01'], TODAY, amountOf).get('2026-01');
  assert.deepEqual([jan.past, jan.upcoming], [420, 0]);
});

test('rule 13 — the pace\'s night split is the weighted one', () => {
  assert.equal(revenueOfNights(crossing, '2026-01-01', '2026-01-31', 720), 420);
  assert.equal(revenueOfNights({ ...crossing, nightWeights: null }, '2026-01-01', '2026-01-31', 720), 432);
});

function withNights(db, id, startDate, prices) {
  db.exec('CREATE TABLE IF NOT EXISTS reservation_nights (reservationId INTEGER, date TEXT, price REAL DEFAULT 0)');
  weights(startDate, prices).forEach((n) => db.prepare('INSERT INTO reservation_nights (reservationId, date, price) VALUES (?, ?, ?)').run(id, n.date, n.price));
}

test('rules 1, 6, 8, 9 — the dashboard ships revenueMonthsByNight beside revenueMonths, with last year\'s line', () => {
  const { db, dashboard } = freshDb({ properties: ['Gite'] });
  const CREATED = '2024-01-02 10:00:00';
  const a = insert(db, { propertyId: 1, startDate: '2026-01-29', endDate: '2026-02-03', balanceAmount: 720, balancePaid: 1, balancePaidDate: '2025-12-20', createdAt: CREATED });
  withNights(db, a, '2026-01-29', [120, 120, 180, 180, 120]);
  const b = insert(db, { propertyId: 1, startDate: '2025-01-29', endDate: '2025-02-02', balanceAmount: 400, balancePaid: 1, balancePaidDate: '2025-02-02', createdAt: CREATED });
  withNights(db, b, '2025-01-29', [100, 100, 100, 100]);
  const { data } = dashboard.getDashboard({ fiscalYear: 2026 });
  const jan = data.revenueMonthsByNight.find((m) => m.month === '2026-01');
  const feb = data.revenueMonthsByNight.find((m) => m.month === '2026-02');
  assert.equal(jan.revenue, 420);
  assert.equal(feb.revenue, 300);
  assert.equal(jan.past, 420);
  assert.equal(jan.internalCash, 0, 'rule 11 — no caisse segment');
  assert.equal(jan.previous, 300, 'rule 9 — January 2025: 3 of 4 nights of 400');
  assert.equal(feb.previous, 100);
  assert.equal(data.revenueMonthsByNight.length, data.revenueMonths.length);
  assert.equal(data.revenueMonths.find((m) => m.month === '2026-01').revenue, 0, 'the cash list is untouched: paid in December 2025');
  assert.ok(jan.totalLabel);
});

test('rule 7 — the logements strip filters the stays of the nights view', () => {
  const { db, dashboard } = freshDb({ properties: ['Gite', 'Tente'] });
  const CREATED = '2024-01-02 10:00:00';
  insert(db, { propertyId: 1, startDate: '2026-03-01', endDate: '2026-03-03', balanceAmount: 200, balancePaid: 1, balancePaidDate: '2026-03-03', createdAt: CREATED });
  insert(db, { propertyId: 2, startDate: '2026-03-10', endDate: '2026-03-12', balanceAmount: 300, balancePaid: 1, balancePaidDate: '2026-03-12', createdAt: CREATED });
  const march = (params) => dashboard.getDashboard({ fiscalYear: 2026, ...params }).data.revenueMonthsByNight.find((m) => m.month === '2026-03').revenue;
  assert.equal(march({}), 500);
  assert.equal(march({ propertyId: 2 }), 300);
});

test('rule 9 — a month with no comparable last year leaves a gap in the line', () => {
  const { db, dashboard } = freshDb({ properties: ['Gite'] });
  insert(db, { propertyId: 1, startDate: '2026-06-10', endDate: '2026-06-12', balanceAmount: 200, balancePaid: 1, balancePaidDate: '2026-06-12', createdAt: '2026-06-01 10:00:00' });
  const { data } = dashboard.getDashboard({ fiscalYear: 2026 });
  assert.ok(data.revenueMonthsByNight.every((m) => m.previous == null), 'GuestFlow held nothing a year earlier');
});
