const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/platform-monthly-nights-and-revenue.md rules 3-4 — a night belongs to the month it is slept, a stay's
// cents are spread over its nights and add up exactly; rule 5 — net, gross, commission, tourist tax out;
// rule 6 — one row per channel, every own channel is « Direct », ranked by net; rule 7 — exact totals.
const { setup, insert, month, cell, Y } = require('./platformMonthlyFixture');
const { spreadStay } = require('../domains/finance/utils/platformMonthly');
const occupancy = require('../domains/finance/utils/financeOccupancy');

const stay = (over) => ({ id: 1, propertyId: 1, net: 0, commission: 0, channel: { key: 'x', label: 'X' }, ...over });
const sum = (parts, key) => parts.reduce((n, p) => n + p[key], 0);

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 3 — 30 July to 3 August gives 2 nights to July and 2 to August, whatever the attribution date', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-07-30`, endDate: `${Y}-08-03`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 400, balancePaid: 1, balancePaidDate: `${Y + 1}-01-05` });
  const data = env.read();
  assert.equal(cell(data, `${Y}-07`, 'platform:airbnb').nights, 2);
  assert.equal(cell(data, `${Y}-08`, 'platform:airbnb').nights, 2);
  assert.equal(cell(data, `${Y}-07`, 'platform:airbnb').net, 200);
  assert.equal(cell(data, `${Y}-08`, 'platform:airbnb').net, 200);
  // The occupancy chart's own count of those nights.
  const rows = env.db.prepare("SELECT propertyId, startDate, endDate FROM reservations WHERE platform = 'Airbnb'").all();
  assert.equal(occupancy.nightsSold(rows, `${Y}-07-01`, `${Y}-07-31`), month(data, `${Y}-07`).total.nights);
  assert.equal(occupancy.nightsSold(rows, `${Y}-08-01`, `${Y}-08-31`), month(data, `${Y}-08`).total.nights);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 3 — a night slept twice in a logement (iCal duplicate) is one night sold', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 100 });
  insert(env.db, { platform: 'Booking', startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-02 10:00:00`, balanceAmount: 100 });
  const data = env.read();
  assert.equal(month(data, `${Y}-05`).total.nights, 2);
  assert.equal(month(data, `${Y}-05`).total.net, 200);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 4 — the rounding remainder goes to the month with most nights, the months add up to the stay', () => {
  // date-literal-ok: pure spreading of a fixed stay, nothing is compared with today
  const parts = spreadStay(stay({ startDate: '2026-01-30', endDate: '2026-02-02', net: 100 }));
  assert.deepEqual(parts.map((p) => [p.month, p.nights, p.net]), [['2026-02', 1, 3333], ['2026-01', 2, 6667]]);
  assert.equal(sum(parts, 'net'), 10000);
  // date-literal-ok: pure spreading of a fixed stay, nothing is compared with today
  const odd = spreadStay(stay({ startDate: '2026-01-31', endDate: '2026-02-02', net: 100.01, commission: 0.01 }));
  // Tie on nights: the earlier month takes the remainder.
  assert.deepEqual(odd.map((p) => [p.month, p.net]), [['2026-02', 5001], ['2026-01', 5000]]);
  assert.equal(sum(odd, 'net'), 10001);
  assert.equal(sum(odd, 'gross'), 10002);
  assert.equal(sum(odd, 'commission'), 1);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 4 — a stay of 0 night gives its whole amount to its arrival month, a negative total is spread like any other', () => {
  // date-literal-ok: pure spreading of a fixed stay, nothing is compared with today
  assert.deepEqual(spreadStay(stay({ startDate: '2026-03-31', endDate: '2026-03-31', net: 80 })).map((p) => [p.month, p.nights, p.net]), [['2026-03', 0, 8000]]);
  // date-literal-ok: pure spreading of a fixed stay, nothing is compared with today
  const refunded = spreadStay(stay({ startDate: '2026-01-30', endDate: '2026-02-02', net: -100 }));
  assert.equal(sum(refunded, 'net'), -10000);
  assert.equal(sum(refunded, 'nights'), 3);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 5 — net is the stay total without the tourist tax, gross adds the commission back', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-04-01`, endDate: `${Y}-04-04`, createdAt: `${Y}-02-01 10:00:00`, balanceAmount: 500, platformCommissionAmount: 75, balancePaid: 1, touristTaxTotal: 30 });
  const c = cell(env.read(), `${Y}-04`, 'platform:airbnb');
  // 500 − 75 commission = 425 earned, of which 30 is tourist tax.
  assert.equal(c.net, 395);
  assert.equal(c.commission, 75);
  assert.equal(c.gross, 470);
  assert.equal(c.commissionRate, 16);
  assert.equal(c.netPerNight, 131.67);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 6 — every own channel is one « Direct » row, platforms keep theirs, ranked by net then nights', () => {
  const env = setup();
  insert(env.db, { platform: 'direct', startDate: `${Y}-06-01`, endDate: `${Y}-06-03`, createdAt: `${Y}-02-01 10:00:00`, balanceAmount: 300 });
  insert(env.db, { platform: 'direct', startDate: `${Y}-06-10`, endDate: `${Y}-06-12`, createdAt: `${Y}-02-01 10:00:00`, balanceAmount: 100 });
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-06-20`, endDate: `${Y}-06-23`, createdAt: `${Y}-02-01 10:00:00`, balanceAmount: 900 });
  insert(env.db, { platform: 'Booking', startDate: `${Y}-06-25`, endDate: `${Y}-06-27`, createdAt: `${Y}-02-01 10:00:00`, balanceAmount: 400 });
  const data = env.read();
  assert.deepEqual(data.channels.map((c) => c.label), ['Airbnb', 'Direct', 'Booking']);
  assert.equal(cell(data, `${Y}-06`, 'direct').nights, 4);
  assert.equal(cell(data, `${Y}-06`, 'direct').net, 400);
  assert.ok(data.channels.every((c) => /^#[0-9A-F]{6}$/i.test(c.color)));
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 6 — a channel with no night in either exercise has no row', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-06-20`, endDate: `${Y}-06-23`, createdAt: `${Y}-02-01 10:00:00`, balanceAmount: 900 });
  // Greengo only sold in Y - 2: neither in Y nor in Y - 1.
  insert(env.db, { platform: 'Greengo', startDate: `${Y - 2}-06-20`, endDate: `${Y - 2}-06-23`, createdAt: `${Y - 2}-02-01 10:00:00`, balanceAmount: 900 });
  assert.deepEqual(env.read().channels.map((c) => c.label), ['Airbnb']);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 7 — month, channel and grand totals are exact sums of cents', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', startDate: `${Y}-01-30`, endDate: `${Y}-02-02`, createdAt: `${Y - 1}-12-01 10:00:00`, balanceAmount: 100.01 });
  insert(env.db, { platform: 'direct', propertyId: 2, startDate: `${Y}-02-01`, endDate: `${Y}-02-05`, createdAt: `${Y - 1}-12-01 10:00:00`, balanceAmount: 33.33 });
  const data = env.read();
  const feb = month(data, `${Y}-02`);
  const cents = (n) => Math.round(n * 100);
  assert.equal(cents(feb.total.net), data.channels.reduce((n, c) => n + cents(feb.cells[c.key].net), 0));
  assert.equal(feb.total.nights, data.channels.reduce((n, c) => n + feb.cells[c.key].nights, 0));
  const yearNet = data.months.reduce((n, m) => n + cents(m.total.net), 0);
  assert.equal(cents(data.totals.all.net), yearNet);
  assert.equal(yearNet, 13334);
  assert.equal(cents(data.totals['platform:airbnb'].net) + cents(data.totals.direct.net), yearNet);
  assert.equal(data.totals.all.nights, 7);
});
