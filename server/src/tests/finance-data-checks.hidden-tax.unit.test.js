// specs/tech/server-test-isolation.md rule 25 — no premise rests on the real date.
// specs/accounting/finance-data-checks.md rules 7 and 19 (prod-data-7): a direct stay's frozen 0 € tax is never hidden
// as a platform's mode change, and the « non déclarée » window is not anchored on the first tick.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, seed, createStay, mark, rowOf } = require('./ledgerFixture');
const financeModel = require('../domains/finance/models/financeModel');
const dataChecks = require('../domains/finance/models/financeDataChecksModel');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

seed();
const finance = financeModel.buildModel(db);
const lastNight = (id) => addDaysToIsoDate(rowOf(id).endDate, -1);
const at = (t, iso, run) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${iso}T12:00:00`).getTime() });
  try { return run(); } finally { t.mock.timers.reset(); }
};
const panel = (t, id, today) => at(t, today, () => dataChecks.getDataChecks({ fiscalYear: Number(lastNight(id).slice(0, 4)) }).data);
const check = (data, key) => data.checks.find((c) => c.key === key);

test('rule 19: a direct stay paid with a frozen 0 € tax is listed as missing', (t) => {
  const id = createStay({ startDate: inDays(400), endDate: inDays(403) });
  db.prepare('UPDATE reservations SET touristTaxTotal = 0 WHERE id = ?').run(id);
  const day = addDaysToIsoDate(rowOf(id).endDate, 1);
  at(t, day, () => assert.equal(mark(id, { balancePaid: true, balancePaidDate: lastNight(id) }).statusCode, 200));
  assert.equal(rowOf(id).touristTaxTotal, 0);
  assert.equal(check(panel(t, id, day), 'tourist-tax-missing').items.some((i) => i.reservationId === id), true);
});

test('rule 7: an unticked month before the first tick is listed', (t) => {
  // Anchored on a month, not on today + N: the premise (two different months) must hold whatever day the suite runs.
  const firstOfMonth = `${inDays(480).slice(0, 7)}-01`;
  const earlyStart = addDaysToIsoDate(firstOfMonth, 5);
  const lateStart = addDaysToIsoDate(earlyStart, 40);
  const early = createStay({ startDate: earlyStart, endDate: addDaysToIsoDate(earlyStart, 2) });
  const late = createStay({ startDate: lateStart, endDate: addDaysToIsoDate(lateStart, 2) });
  for (const id of [early, late]) at(t, addDaysToIsoDate(rowOf(id).endDate, 1), () => mark(id, { balancePaid: true, balancePaidDate: lastNight(id) }));
  at(t, addDaysToIsoDate(rowOf(late).endDate, 1), () => assert.equal(finance.setTouristTaxDeclared({ reservationId: late, declared: true }).ok, true));
  const month = lastNight(early).slice(0, 7);
  assert.ok(month < lastNight(late).slice(0, 7), 'the unticked stay ends in an earlier month than the first tick');
  const data = panel(t, early, addDaysToIsoDate(rowOf(late).endDate, 40));
  assert.equal(check(data, 'tourist-tax-undeclared').items.some((i) => i.month === month), true);
});
