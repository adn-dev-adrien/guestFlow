/**
 * specs/plugins/neat-cancellation-insurance-subscription.md §3.2 rule 7 + specs/payments/editable-deposit-amount.md rules 11, 12 (loop r1
 * prod-data-3) — a stay with no acompte to collect (a 0 € acompte, or the acompte switched off) and its solde paid has its money engaged:
 * the scan enqueues it and a pending job is not dropped. A paid full link no longer ticks the 0 € acompte, so the reader stops asking
 * for that tick.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { freshNeatDb, insertReservation } = require('./neatFixtures');

test('rule 7 — no acompte to collect and the solde paid: eligible, and a pending job is not disqualified', () => {
  const db = freshNeatDb();
  const id = insertReservation(db, { depositPaid: 0, depositDisabled: 0, balancePaid: 1 });
  db.prepare('UPDATE reservations SET depositAmount = 0 WHERE id = ?').run(id);
  const model = buildModel(db);
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(model.findEligibleWithoutJob('staging', '2027-06-01').map((r) => r.id), [id]);
  model.enqueue(id, 'staging', `staging-guestflow-${id}`);
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(model.listPendingDisqualified('staging', '2027-06-01'), []);
  db.close();
});

test('rule 7 — an acompte still to collect, or a solde unpaid, is not engaged', () => {
  const db = freshNeatDb();
  const owed = insertReservation(db, { depositPaid: 0, balancePaid: 1 });
  db.prepare('UPDATE reservations SET depositAmount = 90 WHERE id = ?').run(owed);
  const unpaid = insertReservation(db, { depositPaid: 0, balancePaid: 0 });
  db.prepare('UPDATE reservations SET depositAmount = 0 WHERE id = ?').run(unpaid);
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(buildModel(db).findEligibleWithoutJob('staging', '2027-06-01').map((r) => r.id), []);
  db.close();
});
