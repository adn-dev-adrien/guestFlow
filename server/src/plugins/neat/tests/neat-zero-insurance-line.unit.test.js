/**
 * specs/plugins/neat-cancellation-insurance-subscription.md §3.2 rule 7 (loop dec3 insurance-7) — a line priced 0 is sold only when flagged « offert » (meetch rule 14):
 * a 0 left by a pricing fallback is not a sale, so no policy is bought for it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../subscriptionsModel');
const { freshNeatDb, insertReservation } = require('./neatFixtures');

test('rule 7 — a 0 € line that is not « offert » is not eligible, an offered one is, and a pending job on the former is dropped', () => {
  const db = freshNeatDb();
  const zero = insertReservation(db);
  const offered = insertReservation(db);
  const paid = insertReservation(db);
  db.prepare('UPDATE reservation_options SET totalPrice = 0, offered = 0 WHERE reservationId = ?').run(zero);
  db.prepare('UPDATE reservation_options SET totalPrice = 0, offered = 1 WHERE reservationId = ?').run(offered);
  const model = buildModel(db);
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(model.findEligibleWithoutJob('staging', '2027-06-01').map((r) => r.id), [offered, paid]);
  model.enqueue(zero, 'staging', `staging-guestflow-${zero}`);
  // date-literal-ok: the clock handed to the model it is injected into.
  assert.deepEqual(model.listPendingDisqualified('staging', '2027-06-01').map((j) => j.reservationId), [zero]);
  db.close();
});
