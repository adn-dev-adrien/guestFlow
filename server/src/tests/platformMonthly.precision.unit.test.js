const test = require('node:test');
const assert = require('node:assert/strict');

// The fixture's « today » is pinned (server-test-isolation rule 25): the premises below hold on one calendar, whatever the real month (the group-header test needs a December still running).
test.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T12:00:00') });

// specs/accounting/platform-monthly-nights-and-revenue.md rules 2, 4, 11, 16, 16b, 18 — the precisions: a month's gross is its
// net plus its commission to the cent, a stay across the exercise boundary is split exactly, a bath session
// never counts, a negative channel total has no share, the group header says why it has no change, the
// months not yet over are hatched whichever exercise is shown, and the tracking start is the booking pace's.
const {
  setup, insert, month, cell, Y, THIS_YEAR, TODAY,
} = require('./platformMonthlyFixture');
const { spreadStay } = require('../domains/finance/utils/platformMonthly');

const cents = (n) => Math.round(n * 100);
const group = (data, key) => data.ranking.exercises.find((g) => g.key === key);

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 4 — each month part\'s gross is its net plus its commission, to the cent', () => {
  // date-literal-ok: pure spreading of a fixed stay, nothing is compared with today
  const parts = spreadStay({ id: 1, propertyId: 1, startDate: '2026-01-31', endDate: '2026-02-03', net: 0.01, commission: 0.01, channel: { key: 'x', label: 'X' } });
  assert.equal(parts.length, 2);
  parts.forEach((p) => assert.equal(p.gross, p.net + p.commission));
  assert.equal(parts.reduce((n, p) => n + p.net, 0), 1);
  assert.equal(parts.reduce((n, p) => n + p.commission, 0), 1);
  assert.equal(parts.reduce((n, p) => n + p.gross, 0), 2);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 4 — through the page, every month cell and total keeps gross = net + commission', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-01-31`, endDate: `${Y}-02-03`, createdAt: `${Y - 1}-12-01 10:00:00`, balanceAmount: 100.01, platformCommissionAmount: 0.01 });
  const data = env.read();
  ['01', '02'].forEach((mm) => {
    const c = cell(data, `${Y}-${mm}`, 'platform:airbnb');
    assert.equal(cents(c.gross), cents(c.net) + cents(c.commission));
  });
  assert.equal(cents(data.totals.all.gross), cents(data.totals.all.net) + cents(data.totals.all.commission));
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 3 — a stay across the exercise boundary (30 Sept to 3 Oct, September closing) is split between the two exercises, amounts exact', () => {
  const env = setup({ closingMonth: 9 });
  insert(env.db, { platform: 'Airbnb', startDate: `${Y - 1}-09-30`, endDate: `${Y - 1}-10-03`, createdAt: `${Y - 2}-12-01 10:00:00`, balanceAmount: 100.01 });
  const data = env.read();
  // Exercise Y runs October Y-1 to September Y: it holds the two October nights.
  assert.equal(data.exercise.from, `${Y - 1}-10-01`);
  assert.equal(cell(data, `${Y - 1}-10`, 'platform:airbnb').nights, 2);
  assert.equal(cell(data, `${Y - 1}-10`, 'platform:airbnb').net, 66.67);
  assert.deepEqual(group(data, Y).rows.net.map((r) => [r.label, r.net, r.nights]), [['Airbnb', 66.67, 2]]);
  assert.deepEqual(group(data, Y - 1).rows.net.map((r) => [r.label, r.net, r.nights]), [['Airbnb', 33.34, 1]]);
  assert.equal(cents(group(data, Y).total.net) + cents(group(data, Y - 1).total.net), 10001);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 2 — a bath session (resource_bookings row) is never counted', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 100 });
  const before = JSON.stringify(env.read().totals);
  env.db.exec('CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, resourceId INTEGER, clientId INTEGER, propertyId INTEGER, date TEXT, startTime TEXT, endTime TEXT, totalPrice REAL, paid INTEGER)');
  env.db.prepare('INSERT INTO resource_bookings (resourceId, clientId, propertyId, date, startTime, endTime, totalPrice, paid) VALUES (1, 1, 1, ?, ?, ?, 80, 1)').run(`${Y}-05-10`, '10:00', '11:00');
  const data = env.read();
  assert.equal(JSON.stringify(data.totals), before);
  assert.equal(data.totals.all.nights, 2);
  assert.deepEqual(data.channels.map((c) => c.label), ['Airbnb']);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — a channel whose exercise net is negative shows no share, the others still add up to 100', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', propertyId: 1, startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 300 });
  insert(env.db, { platform: 'direct', propertyId: 2, startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 100 });
  insert(env.db, { platform: 'Booking', propertyId: 3, startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: -50 });
  const rows = group(env.read({ rang: '1' }), Y).rows.net;
  assert.deepEqual(rows.map((r) => [r.label, r.net, r.share]), [['Airbnb', 300, 75], ['Direct', 100, 25], ['Booking', -50, null]]);
  assert.equal(rows.reduce((n, r) => n + (r.share || 0), 0), 100);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16 — the group header compares December on last year\'s final figure, « pas d\'an dernier » for the oldest', () => {
  const env = setup({ imported: false });
  insert(env.db, { platform: 'Airbnb', startDate: `${THIS_YEAR - 1}-12-10`, endDate: `${THIS_YEAR - 1}-12-12`, createdAt: `${TODAY} 08:00:00`, balanceAmount: 100 });
  insert(env.db, { platform: 'Airbnb', startDate: `${THIS_YEAR}-01-10`, endDate: `${THIS_YEAR}-01-12`, createdAt: `${TODAY} 08:00:00`, balanceAmount: 100 });
  const data = env.model.getPlatformsMonthly({ exercice: THIS_YEAR }).data;
  const now = group(data, THIS_YEAR);
  // specs/accounting/finance-last-year-whole-exercise.md rule 1 — December of this exercise is not over, yet it compares on last December's final figure: the group has a change (both measures down 100 %: nothing sold this December).
  // specs/accounting/finance-channels-and-stays.md rules 13 and 16 — the two new measures ride along.
  assert.deepEqual(now.change, { nights: -100, net: -100, stays: -100, basket: null });
  assert.equal(group(data, THIS_YEAR - 1).changeNote, "pas d'an dernier");
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 16b — the year view hatches the months not yet over of any exercise shown', () => {
  const env = setup();
  const out = env.model.getPlatformsMonthly({ exercice: THIS_YEAR + 1 });
  assert.equal(out.ok, true);
  const future = `${THIS_YEAR + 1}-06`;
  insert(env.db, { platform: 'Airbnb', startDate: `${future}-10`, endDate: `${future}-12`, createdAt: `${TODAY} 08:00:00`, balanceAmount: 100 });
  const data = env.model.getPlatformsMonthly({ exercice: THIS_YEAR + 1 }).data;
  const column = data.ranking.yearView.find((c) => c.key === THIS_YEAR + 1);
  const seg = column.segments['platform:airbnb'];
  assert.deepEqual([seg.nights.done, seg.nights.pending, seg.net.done, seg.net.pending], [0, 2, 0, 100]);
  // The caption « ne compte que ce qui est déjà vendu » follows the months not over, not the current flag.
  assert.equal(group(data, THIS_YEAR + 1).ahead, true);
  assert.equal(group(data, THIS_YEAR + 1).current, false);
  assert.equal(group(setup().read(), Y).ahead, false);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 18 — month labels leave the server capitalised', () => {
  const data = setup().read();
  assert.equal(month(data, `${Y}-10`).label, `Octobre ${Y}`);
  assert.equal(month(data, `${Y}-10`).previousLabel, `octobre ${Y - 1}`);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 10 — the tracking start read from the creation days alone is the booking pace\'s one', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', propertyId: 2, startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y - 3}-03-01 10:00:00`, balanceAmount: 100 });
  insert(env.db, { platform: 'Booking', propertyId: 1, kind: 'cancelled', startDate: `${Y}-06-10`, endDate: `${Y}-06-12`, createdAt: `${Y - 4}-02-01 23:30:00`, balanceAmount: 100 });
  [undefined, 1, 2].forEach((propertyId) => {
    assert.equal(env.finance.getPaceStart({ propertyId }), env.dashboard.trackingStart(propertyId));
  });
  assert.equal(env.finance.getPaceStart({ propertyId: 3 }), null);
});
