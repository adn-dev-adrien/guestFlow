// specs/planning/mobile-dashboard-exercise-cash.md rule 23 — the « Encaissé » pill and the « Trésorerie de l'exercice » sentence give one change:
// what was received by the same day in both years. Clock pinned in the middle of October 2026 (calendar exercises).
const { mock } = require('node:test');

const NOON = Date.UTC(2026, 9, 18, 11);
mock.timers.enable({ apis: ['Date'], now: NOON });
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { freshDb, insert } = require('./financeDashboardFixture');

const KNOWN_SINCE = '2023-12-02 10:00:00'; // date-literal-ok: rows written straight to the table, clock pinned

function setup() {
  const env = freshDb({ properties: ['Gite'] });
  let id = 9500;
  const stay = (startDate, endDate, balanceAmount, extra = {}) => insert(env.db, {
    id: (id += 1), propertyId: 1, startDate, endDate, balanceAmount, balancePaid: 1, balancePaidDate: endDate, createdAt: KNOWN_SINCE, ...extra,
  });
  const upcoming = { balancePaid: 0, balancePaidDate: null };
  stay('2024-03-10', '2024-03-12', 50);
  // Last year, by 18 October: 100 (March) + 200 (October) + 60 (acompte of December). After it: 400 (end of October) + 300 (December).
  stay('2025-03-10', '2025-03-12', 100);
  stay('2025-10-05', '2025-10-08', 200);
  stay('2025-10-25', '2025-10-28', 400);
  stay('2025-12-10', '2025-12-12', 300, { depositAmount: 60, depositPaid: 1, depositPaidDate: '2025-09-01' }); // date-literal-ok
  // This year, by today: 150 + 480 + 90 (acompte of December).
  stay('2026-03-10', '2026-03-12', 150);
  stay('2026-10-05', '2026-10-08', 480);
  stay('2026-10-25', '2026-10-28', 500, upcoming);
  stay('2026-12-20', '2026-12-23', 250, { ...upcoming, depositAmount: 90, depositPaid: 1, depositPaidDate: '2026-09-01' }); // date-literal-ok
  return { ...env, stay };
}

const pill = (d) => { const { current, previous, change } = d.comparison.metrics.collected; return { current, previous, change }; };
// What the sentence reads on today, or on the exercise's end once it is over.
const sentence = ({ cashProjection: p }) => {
  const point = p.daily.find((x) => x.date === (p.today > p.to ? p.to : p.today));
  return { current: point.compared ?? point.receivedCumulative, previous: point.previous, change: point.previousChange };
};

test('the exercise under way: received by the same day, the acomptes of the months to come included in both years', () => {
  const d = setup().dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.deepEqual(pill(d), { current: 720, previous: 360, change: 100 });
  assert.deepEqual(sentence(d), pill(d));
  assert.equal(pill(d).current, d.tiles.collected.amount, 'the pill compares the amount the tile shows');
  assert.equal(d.comparison.metrics.revenue.previous, 700, 'the other figures keep the whole months up to the current one');
});

test('the current month is not set against a whole month of last year', () => {
  const d = setup().dashboard.getDashboard({ fiscalYear: 2026, period: 'month', month: '2026-10' }).data;
  assert.deepEqual(pill(d), { current: 480, previous: 200, change: 140 });
  assert.deepEqual(sentence(d), pill(d));
});

test('an exercise over: last year is final, a payment received less than a year ago included', () => {
  const { dashboard, stay } = setup();
  stay('2024-12-10', '2024-12-12', 30, { depositAmount: 70, depositPaid: 1, depositPaidDate: '2025-11-20' }); // date-literal-ok
  const d = dashboard.getDashboard({ fiscalYear: 2025 }).data;
  assert.deepEqual(pill(d), { current: 1060, previous: 150, change: 606.7 });
  assert.deepEqual(sentence(d), pill(d));
});

test('a last year known in part: both years over the months it has', () => {
  const env = freshDb({ properties: ['Gite'] });
  const put = (startDate, endDate, balanceAmount) => insert(env.db, { propertyId: 1, startDate, endDate, balanceAmount, balancePaid: 1, balancePaidDate: endDate, createdAt: KNOWN_SINCE });
  put('2025-08-10', '2025-08-12', 200);
  put('2026-02-10', '2026-02-12', 5000);
  put('2026-08-10', '2026-08-12', 300);
  const d = env.dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.deepEqual(pill(d), { current: 300, previous: 200, change: 50 });
  assert.deepEqual(sentence(d), pill(d));
});

test('custom dates running past an exercise already over stop on the same day too', () => {
  const d = setup().dashboard.getDashboard({ fiscalYear: 2025, period: 'custom', from: '2026-03-01', to: '2026-12-31' }).data; // date-literal-ok: the pinned clock
  assert.deepEqual(pill(d), { current: 720, previous: 360, change: 100 });
  const { daily } = d.cashProjection;
  const end = daily.find((p) => p.date === '2025-12-31'); // date-literal-ok
  assert.deepEqual([end.receivedCumulative, end.previous, end.previousChange], [720, 360, 100], 'the sentence gives the same change');
});

test('the exercise\'s last day: last year\'s late receipts sit on it, in the pill as in the sentence', (t) => {
  t.after(() => mock.timers.setTime(NOON));
  mock.timers.setTime(Date.UTC(2026, 11, 31, 11));
  const { dashboard, stay } = setup();
  stay('2025-12-15', '2025-12-17', 30, { depositAmount: 70, depositPaid: 1, depositPaidDate: '2026-01-08' }); // date-literal-ok
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.equal(pill(d).previous, 1160);
  assert.deepEqual(sentence(d), pill(d));
});

test('a voucher spent on an acompte is taken back on the day it paid, in both years', (t) => {
  t.after(() => registry.reset());
  const { db, dashboard } = setup();
  for (const [id, year] of [[9801, 2025], [9802, 2026]]) {
    insert(db, { id, propertyId: 1, startDate: `${year}-12-15`, endDate: `${year}-12-17`, depositAmount: 300, depositPaid: 1, depositPaidDate: `${year}-09-10`, balanceAmount: 0, createdAt: KNOWN_SINCE });
    const settlement = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents) VALUES (?, 'bucket', 'deposit', ?, 30000)").run(id, `${year}-09-10`);
    db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, source) VALUES (?, 0, 'prepaid', 30000, 'fakeVoucher')").run(settlement.lastInsertRowid);
  }
  const sale = (date) => ({ date, revenue: 300, revenueHt: 250, internalCash: 0, collected: 300, toCollect: 0, ref: null, label: 'Bon', nature: 'Bon cadeau' });
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  const ctx = createContext('fake-vouchers', { db: {} });
  ctx.prepaid({ source: 'fakeVoucher', label: 'Bon cadeau', apply: () => null, held: () => 0, settle: () => null, release: () => null });
  ctx.financeActivity(({ from, to }) => [{
    key: 'vouchers', name: 'Bons cadeaux', order: 20, entries: [sale('2025-06-01'), sale('2026-06-01')].filter((e) => e.date >= from && e.date <= to), measure: null, caption: '', // date-literal-ok
  }]);
  const d = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.deepEqual(pill(d), { current: 1020, previous: 660, change: 54.5 }, 'each voucher counts once: 720 + 300 and 360 + 300');
  assert.deepEqual(sentence(d), pill(d));
});

test('the notice, which names whole months, says « Encaissé » compares by the same day', () => {
  const { dashboard } = setup();
  const notice = (q) => dashboard.getDashboard(q).data.comparison.notice;
  assert.equal(notice({ fiscalYear: 2026 }), "Comparé à l'an dernier de janvier à octobre, mois en cours compris. « Encaissé » se compare à la même date.");
  assert.doesNotMatch(notice({ fiscalYear: 2025 }) || '', /Encaissé/);
});

test('a plugin card, which has no treasury chart, compares its entries by the same day', (t) => {
  t.after(() => registry.reset());
  const { dashboard } = setup();
  const entry = (date, amount) => ({ date, revenue: amount, revenueHt: 0, internalCash: 0, collected: amount, toCollect: 0, ref: '/passages/7', label: 'Bain', nature: 'Séance de bain' });
  const entries = [entry('2025-10-10', 40), entry('2025-10-30', 500), entry('2026-10-10', 60)]; // date-literal-ok
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('fake-bath', { db: {} }).financeActivity(({ from, to }) => [{
    key: 'bath-1', name: 'Bain nordique', order: 10, entries: entries.filter((e) => e.date >= from && e.date <= to), measure: null, caption: '',
  }]);
  const all = dashboard.getDashboard({ fiscalYear: 2026 }).data;
  assert.deepEqual(pill(all), { current: 780, previous: 400, change: 95 });
  assert.deepEqual(sentence(all), pill(all));
  const card = dashboard.getDashboard({ fiscalYear: 2026, propertyId: all.activities[0].id }).data;
  assert.equal(card.cashProjection, null);
  assert.deepEqual(pill(card), { current: 60, previous: 40, change: 50 });
});
