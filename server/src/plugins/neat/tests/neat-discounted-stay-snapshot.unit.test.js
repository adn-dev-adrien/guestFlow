/**
 * specs/plugins/neat-cancellation-insurance-subscription.md rule 14bis (loop dec3 insurance-1) — Neat is told the net base and the net line of a discounted stay,
 * and `totalAmount` is the stay price less that same net line.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildStaySnapshot } = require('../subscriptionRunner');
const { freshNeatDb, insertReservation } = require('./neatFixtures');

test('rule 14bis — a 50 % code on 1 000 € with a 65 € line: accommodation 500, line 32,50, total = stay price less the net line', () => {
  const db = freshNeatDb();
  const id = insertReservation(db, { startDate: '2027-07-01', endDate: '2027-07-11' }); // date-literal-ok: fixed input of a pure function.
  db.prepare('UPDATE reservation_options SET totalPrice = 65, unitPrice = 65, billedUnits = 1, priceType = ? WHERE reservationId = ?').run('per_stay', id);
  db.prepare("UPDATE reservations SET stayDiscountMode = 'percent', stayDiscountValue = 50 WHERE id = ?").run(id);
  const snapshot = buildStaySnapshot(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id));
  assert.equal(snapshot.accommodationAmount, 500);
  assert.equal(snapshot.insuranceAmount, 32.5);
  assert.equal(snapshot.totalAmount, 500);
  db.close();
});
