const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-channels-and-stays.md rule 20 — the server flags the month in progress, the page words it « en cours » (never « à venir »).
const {
  setup, insert, month, Y, THIS_YEAR, TODAY,
} = require('./platformMonthlyFixture');

test('specs/accounting/finance-channels-and-stays.md rule 20 — only the month of today is flagged `current`, and it is not over', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', createdAt: `${Y - 2}-06-01 10:00:00`, startDate: `${Y}-07-10`, endDate: `${Y}-07-13`, balanceAmount: 300 });
  const data = env.read({ exercice: THIS_YEAR });
  const ym = TODAY.slice(0, 7);
  const flagged = data.months.filter((m) => m.current).map((m) => m.month);
  assert.deepEqual(flagged, [ym]);
  assert.equal(month(data, ym).over, false);
});
