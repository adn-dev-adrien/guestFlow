process.env.TZ = 'Europe/Paris'; // the zone the server declares at boot (shared/serverTimezone.js): the day these tests read is Paris's
const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/stay-profile.md §3 rules 2, 3, 4, 6-10 and 16, as amended by specs/accounting/finance-channels-and-stays.md
// rule 15 — the « Répartition des séjours »: the exercise and logement filter, non-cancelled stays only, counted at
// arrival, the three breakdowns (length, lead time, price band) and their bucket edges, shares adding up to 100 and the
// source of every panel. The channel breakdown and the monthly basket moved to « Canaux et séjours »
// (platformMonthly.stays-basket tests).
const { freshDb, insert, TODAY, THIS_YEAR } = require('./financeDashboardFixture');
const stayProfileModel = require('../domains/finance/models/stayProfileModel');
const {
  bucketOf, percentShares, leadDays, withoutTouristTax,
} = require('../domains/reservations/utils/stayProfile');
const {
  LENGTH_BUCKETS, LEAD_BUCKETS, PRICE_BUCKETS,
} = require('../domains/pricing/constants/stayProfileBuckets');
const { addDays } = require('../domains/finance/utils/financeOccupancy');
const fiscalYearUtil = require('../domains/finance/utils/fiscalYear');
const yoy = require('../domains/finance/utils/yearOverYear');

const at = (n) => addDays(TODAY, n);
const sumOf = (rows, key) => rows.reduce((n, r) => n + (r[key] || 0), 0);

// The current exercise (calendar year in the fixture): stays are placed by arrival inside it, whatever today is. The
// initial import is far before, so later booking days are trusted.
const day = (mm, dd) => `${THIS_YEAR}-${mm}-${dd}`;
const booked = (mm, dd) => `${day(mm, dd)} 12:00:00`;
function setup() {
  const env = freshDb();
  env.profile = stayProfileModel.buildModel(env.db);
  insert(env.db, { startDate: `${THIS_YEAR - 2}-01-10`, endDate: `${THIS_YEAR - 2}-01-12`, createdAt: `${THIS_YEAR - 2}-01-02 12:00:00`, balanceAmount: 100 });
  return env;
}
const dim = (data, key) => data.dimensions.find((d) => d.key === key).rows;
const row = (data, key, bucket) => dim(data, key).find((r) => r.key === bucket);

test('rules 6-8 — bucket edges read their inclusive upper bound', () => {
  const key = (v, b) => bucketOf(v, b).key;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 30].map((n) => key(n, LENGTH_BUCKETS)), ['n1-2', 'n1-2', 'n3-4', 'n3-4', 'n5-6', 'n5-6', 'n7+', 'n7+']);
  assert.deepEqual([0, 6, 7, 30, 31, 90, 91, 400].map((n) => key(n, LEAD_BUCKETS)), ['d0-6', 'd0-6', 'd7-30', 'd7-30', 'd31-90', 'd31-90', 'd91+', 'd91+']);
  assert.deepEqual([1, 29999, 30000, 80000, 80001].map((c) => key(c, PRICE_BUCKETS)), ['p0-299', 'p0-299', 'p300-800', 'p300-800', 'p800+']);
});

test('rule 9 — whole percents add up to exactly 100, or none at all', () => {
  assert.deepEqual(percentShares([1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(percentShares([2, 1]), [67, 33]);
  assert.deepEqual(percentShares([1, 1, 1, 1, 1, 1, 1]).reduce((n, v) => n + v, 0), 100);
  assert.deepEqual(percentShares([0, 5, 0]), [0, 100, 0]);
  assert.deepEqual(percentShares([0, 0]), [null, null]);
  assert.deepEqual(percentShares([]), []);
  assert.deepEqual(percentShares([500, -100]), [null, null]);
});

test('rule 7 — the lead time: same day is 0, a fiche entered after arrival or on the import is unknown', () => {
  const start = at(10);
  const paceStart = at(-300);
  assert.equal(leadDays(at(10), start, paceStart), 0);
  assert.equal(leadDays(at(3), start, paceStart), 7);
  assert.equal(leadDays(at(11), start, paceStart), null);
  assert.equal(leadDays(at(-301), start, paceStart), null);
  assert.equal(leadDays(at(-300), start, paceStart), 310);
  assert.equal(leadDays(null, start, paceStart), null);
  assert.equal(leadDays(at(3), start, null), null);
});

test('rules 2, 4 and 9 — non-cancelled stays arriving in the exercise, totals equal to the exercise\'s stays', () => {
  const { db, profile, dashboard } = setup();
  insert(db, { startDate: day('03', '10'), endDate: day('03', '12'), createdAt: booked('02', '20'), balanceAmount: 250 });
  insert(db, { startDate: day('05', '05'), endDate: day('05', '12'), createdAt: booked('01', '02'), balanceAmount: 900.5 });
  insert(db, { kind: 'cancelled', startDate: day('06', '20'), endDate: day('06', '25'), createdAt: booked('02', '01'), balanceAmount: 600 });
  insert(db, { kind: 'devis', startDate: day('06', '20'), endDate: day('06', '25'), createdAt: booked('02', '01'), balanceAmount: 700 });
  const { data } = profile.getStayProfile({ fiscalYear: THIS_YEAR });
  const hero = dashboard.getDashboard({ fiscalYear: THIS_YEAR }).data.hero;
  assert.deepEqual(data.totals, { count: 2, amount: 1150.5 });
  assert.equal(data.totals.count, hero.stays);
  assert.equal(data.empty, false);
  assert.deepEqual(data.dimensions.map((d) => d.key), ['length', 'lead', 'price']);
  for (const d of data.dimensions) {
    assert.equal(sumOf(d.rows, 'count'), 2, d.key);
    assert.equal(Math.round(sumOf(d.rows, 'amount') * 100), 115050, d.key);
    assert.equal(sumOf(d.rows, 'countPercent'), 100, d.key);
    assert.equal(sumOf(d.rows, 'amountPercent'), 100, d.key);
  }
  assert.equal(row(data, 'length', 'n1-2').count, 1);
  assert.equal(row(data, 'length', 'n7+').amount, 900.5);
  assert.equal(row(data, 'lead', 'd7-30').count, 1);
  assert.equal(row(data, 'lead', 'd91+').count, 1);
  assert.equal(row(data, 'price', 'p800+').amountPercent, 78);
  assert.equal(row(data, 'price', 'p0-299').amountPercent, 22);
});

test('rule 15 — a stay counts in the exercise of its arrival, wherever it is paid', () => {
  const { db, profile } = setup();
  // Arrives last December, paid and ending this year: it belongs to last year's exercise.
  insert(db, {
    startDate: `${THIS_YEAR - 1}-12-29`, endDate: day('01', '03'), createdAt: `${THIS_YEAR - 1}-11-01 12:00:00`,
    balanceAmount: 400, balancePaid: 1, balancePaidDate: day('01', '03'),
  });
  insert(db, { startDate: day('07', '10'), endDate: day('07', '12'), createdAt: booked('02', '01'), balanceAmount: 100 });
  assert.equal(profile.getStayProfile({ fiscalYear: THIS_YEAR }).data.totals.count, 1);
  assert.equal(profile.getStayProfile({ fiscalYear: THIS_YEAR - 1 }).data.totals.count, 1);
});

test('rule 7 — a fiche created after its arrival and a stay of the initial import have no lead time', () => {
  const { db, profile } = setup();
  insert(db, { startDate: day('03', '10'), endDate: day('03', '12'), createdAt: booked('03', '13'), balanceAmount: 100 });
  insert(db, { startDate: day('04', '10'), endDate: day('04', '12'), createdAt: booked('04', '10'), balanceAmount: 100 });
  insert(db, { startDate: day('05', '10'), endDate: day('05', '13'), createdAt: `${THIS_YEAR - 2}-01-02 12:00:00`, balanceAmount: 100 });
  const { data } = profile.getStayProfile({ fiscalYear: THIS_YEAR });
  const lead = dim(data, 'lead');
  assert.deepEqual(lead.map((r) => r.key), ['d0-6', 'd7-30', 'd31-90', 'd91+', 'unknown']);
  assert.equal(row(data, 'lead', 'unknown').count, 2);
  assert.equal(row(data, 'lead', 'unknown').label, 'Date de réservation inconnue');
  assert.equal(row(data, 'lead', 'd0-6').count, 1);
});

test('rules 8 and 10 — a stay at 0 € is « Sans montant », listed last and only when it holds a stay', () => {
  const { db, profile } = setup();
  insert(db, { startDate: day('03', '10'), endDate: day('03', '12'), createdAt: booked('02', '01'), balanceAmount: 300 });
  let { data } = profile.getStayProfile({ fiscalYear: THIS_YEAR });
  assert.deepEqual(dim(data, 'price').map((r) => r.key), ['p0-299', 'p300-800', 'p800+']);
  assert.equal(row(data, 'price', 'p300-800').count, 1);
  insert(db, { startDate: day('04', '10'), endDate: day('04', '12'), createdAt: booked('02', '01'), balanceAmount: 0 });
  ({ data } = profile.getStayProfile({ fiscalYear: THIS_YEAR }));
  assert.deepEqual(dim(data, 'price').map((r) => r.key), ['p0-299', 'p300-800', 'p800+', 'unpriced']);
  assert.deepEqual([row(data, 'price', 'unpriced').count, row(data, 'price', 'unpriced').amountPercent], [1, 0]);
});

test('rule 3 — the logement filter narrows every breakdown', () => {
  const { db, profile } = setup();
  insert(db, { propertyId: 1, startDate: day('03', '10'), endDate: day('03', '12'), createdAt: booked('02', '01'), balanceAmount: 250 });
  insert(db, { propertyId: 2, startDate: day('03', '10'), endDate: day('03', '17'), createdAt: booked('02', '01'), balanceAmount: 900 });
  const { data } = profile.getStayProfile({ fiscalYear: THIS_YEAR, propertyId: '2' });
  assert.equal(data.propertyId, 2);
  assert.deepEqual(data.totals, { count: 1, amount: 900 });
  assert.equal(row(data, 'length', 'n7+').count, 1);
  assert.deepEqual(data.properties.map((p) => p.name), ['Gite', 'Tente', 'Yourte']);
});

test('rule 4 — an empty exercise: every fixed bucket at 0, no share', () => {
  const { profile } = setup();
  const { data } = profile.getStayProfile({ fiscalYear: THIS_YEAR });
  assert.equal(data.empty, true);
  assert.deepEqual(data.totals, { count: 0, amount: 0 });
  assert.deepEqual(dim(data, 'length').map((r) => [r.count, r.countPercent, r.amountPercent, r.countBar]), [[0, null, null, 0], [0, null, null, 0], [0, null, null, 0], [0, null, null, 0]]);
  assert.equal(dim(data, 'lead').length, 4);
});

test('rule 1 — the dashboard\'s exercise and logement refusals; no month or custom window any more (finance-channels-and-stays rule 12)', () => {
  const { profile, dashboard } = setup();
  const same = (params) => {
    const a = profile.getStayProfile(params);
    const b = dashboard.getDashboard(params);
    assert.deepEqual([a.ok, a.status, a.error], [b.ok, b.status, b.error]);
    return a;
  };
  assert.equal(same({ propertyId: '99' }).error, 'Logement inconnu.');
  assert.equal(profile.getStayProfile({ period: 'custom', from: at(10), to: at(1) }).ok, true, 'the period parameters are ignored');
  assert.deepEqual(profile.getStayProfile({}).data.fiscalYear, dashboard.getDashboard({}).data.fiscalYear);
});

test('rule 12 — before a year of booking dates, a month not over has no N-1', () => {
  // As specs/accounting/finance-dashboard-redesign.md rule 33 reads it.
  assert.equal(yoy.lastYearReading('2026-10', { today: '2026-11-05', snapshotKnown: false }), 'final'); // date-literal-ok: a pure function of its input
  assert.equal(yoy.lastYearReading('2026-11', { today: '2026-11-05', snapshotKnown: false }), null); // date-literal-ok: a pure function of its input
  assert.equal(yoy.lastYearReading('2026-11', { today: '2026-11-05', snapshotKnown: true }), 'knownAt'); // date-literal-ok: a pure function of its input
});

test('rule 14 — the tax split on its edges', () => {
  assert.equal(withoutTouristTax({ totalSejour: 330, taxInTotal: 30 }), 300);
  assert.equal(withoutTouristTax({ totalSejour: 150 }), 150);
  assert.equal(withoutTouristTax({ totalSejour: 150, taxInTotal: -5 }), 150);
});

test('rule 16 — the 0–1 shares are the whole percents over 100, null with them', () => {
  const { db, profile } = setup();
  insert(db, { startDate: day('03', '10'), endDate: day('03', '12'), createdAt: booked('02', '01'), balanceAmount: 100 });
  insert(db, { startDate: day('04', '10'), endDate: day('04', '12'), createdAt: booked('02', '01'), balanceAmount: 100 });
  insert(db, { startDate: day('05', '10'), endDate: day('05', '13'), createdAt: booked('02', '01'), balanceAmount: 100, platform: 'Airbnb' });
  const { data } = profile.getStayProfile({ fiscalYear: THIS_YEAR });
  for (const d of data.dimensions) {
    for (const r of d.rows) {
      assert.equal(r.countShare, r.countPercent == null ? null : r.countPercent / 100);
      assert.equal(r.amountShare, r.amountPercent == null ? null : r.amountPercent / 100);
    }
    assert.equal(Math.round(sumOf(d.rows, 'countShare') * 100), 100, d.key);
  }
  const empty = setup().profile.getStayProfile({ fiscalYear: THIS_YEAR }).data;
  assert.ok(dim(empty, 'price').every((r) => r.countShare === null && r.amountShare === null));
  assert.ok(data.dimensions.every((d) => d.source === 'stays' && d.sourceLabel === 'Sur les montants des séjours'));
});

test('rule 30 — an exercise before the first one with data is still listed among the options', () => {
  const { db } = freshDb();
  insert(db, { startDate: day('03', '10'), endDate: day('03', '12'), balanceAmount: 100 });
  const current = fiscalYearUtil.containing(12, TODAY);
  const data = stayProfileModel.buildModel(db).getStayProfile({ fiscalYear: current.key - 3 }).data;
  assert.equal(data.fiscalYear.key, current.key - 3);
  assert.ok(data.fiscalYears.some((f) => f.key === current.key - 3));
  assert.deepEqual(data.fiscalYears.map((f) => f.key), [...data.fiscalYears.map((f) => f.key)].sort((a, b) => b - a));
});
