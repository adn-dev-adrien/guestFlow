const test = require('node:test');
const assert = require('node:assert/strict');

const { db, inDays, freshProperty, addStay } = require('./datesTakenFixture');
const { conflictCheckerFor } = require('../domains/payments/utils/paymentEffectDeps');

// specs/payments/payment-link-lifecycle.md rule 56: the post-payment conflict check honours the
// early check-in / late check-out night blocks, like every other availability caller.
const close = (propertyId, start, end) => db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (?, 'Travaux', ?, ?)").run(propertyId, start, end);

test('a stay leaving at 18:00 conflicts with a closure starting its departure day', () => {
  const propertyId = freshProperty();
  const id = addStay({ propertyId, start: inDays(30), end: inDays(33), checkOutTime: '18:00' });
  close(propertyId, inDays(33), inDays(34));
  assert.equal(conflictCheckerFor(db)({ reservationId: id }), true);
});

test('the same stay leaving at 10:00 does not conflict', () => {
  const propertyId = freshProperty();
  const id = addStay({ propertyId, start: inDays(30), end: inDays(33), checkOutTime: '10:00' });
  close(propertyId, inDays(33), inDays(34));
  assert.equal(conflictCheckerFor(db)({ reservationId: id }), false);
});
