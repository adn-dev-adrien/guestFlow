/**
 * specs/plugins/meetch-cancellation-insurance.md rule 14 — a direct stay paid through an installment plan has its money engaged from the first installment paid
 * (loop dec3 money-1): depositPaid / balancePaid stay 0 on a plan, the money sits in installmentsPaidAmount.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { freshMeetchDb, insertReservation } = require('./meetchFixtures');

test('rule 7 — a plan with an installment paid is eligible, a pending job survives, an untouched plan is not engaged', () => {
  const db = freshMeetchDb();
  const paid = insertReservation(db, { depositPaid: 0, balancePaid: 0 });
  const unpaid = insertReservation(db, { depositPaid: 0, balancePaid: 0 });
  db.prepare('UPDATE reservations SET installmentsPaidAmount = 603, installmentsUnpaidAmount = 1206, installmentsTarget = 1809 WHERE id = ?').run(paid);
  db.prepare('UPDATE reservations SET installmentsPaidAmount = 0, installmentsUnpaidAmount = 1809, installmentsTarget = 1809 WHERE id = ?').run(unpaid);
  const model = buildModel(db);
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(model.findEligibleWithoutJob('preprod', '2027-06-01').map((r) => r.id), [paid]);
  model.enqueue(paid, 'preprod');
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(model.listPendingDisqualified('preprod', '2027-06-01'), []);
  db.close();
});
