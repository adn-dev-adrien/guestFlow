// specs/accounting/finance-dashboard-redesign.md rule 22 (loop dec3 money-2) — the months of the exercise add up to the
// exercise's revenue when a stay is paid through an installment plan (part-paid and fully paid): `yearRows` selects the
// two installment aggregates, so `totalSejour` reads the plan instead of 0.
const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, insert, sum, THIS_YEAR } = require('./financeDashboardFixture');
const { buildModel: buildInstallmentsModel } = require('../domains/payments/models/installmentsModel');

const Y = THIS_YEAR - 2;

function plan(db, id, paidCount) {
  const installments = buildInstallmentsModel(db);
  const rows = installments.replacePlan(id, [
    { number: 1, dueDate: `${Y}-01-10`, amountCents: 20000 },
    { number: 2, dueDate: `${Y}-03-10`, amountCents: 20000 },
    { number: 3, dueDate: `${Y}-05-10`, amountCents: 20000 },
  ], 60000);
  rows.slice(0, paidCount).forEach((row) => installments.markPaid(row.id, { paidDate: row.dueDate, method: 'transfer' }));
}

test('rule 22 — Σ months = yearTotal = revenueTotal with a part-paid and a fully paid plan', () => {
  const { db, finance } = freshDb();
  const part = insert(db, { startDate: `${Y}-06-14`, endDate: `${Y}-06-17`, finalPrice: 600, depositAmount: 0, balanceAmount: 0 });
  const full = insert(db, { startDate: `${Y}-09-14`, endDate: `${Y}-09-17`, finalPrice: 600, depositAmount: 0, balanceAmount: 0 });
  insert(db, { startDate: `${Y}-07-01`, endDate: `${Y}-07-05`, balanceAmount: 500 });
  plan(db, part, 2);
  plan(db, full, 3);
  const s = finance.getSummary({ from: `${Y}-01-01`, to: `${Y}-12-31`, fiscalYear: Y });
  assert.equal(s.yearTotal, 1700);
  assert.equal(s.revenueTotal, 1700);
  assert.equal(sum(s.exerciseMonths, 'revenue'), 1700);
});
