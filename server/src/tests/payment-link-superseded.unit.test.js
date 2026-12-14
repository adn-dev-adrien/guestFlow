// specs/payments/payment-link-lifecycle.md rule 12 — a stay set aside as a duplicate (`superseded`) withdraws its open links
// (`cancelReason = 'superseded'`, deactivation owed): in the lifecycle pass (rule 16, its own row or the stay its devis
// became).

const test = require('node:test');
const assert = require('node:assert/strict');

const { db, inDays, freshProperty, addStay, addLink, linkOf } = require('./datesTakenFixture');
const { retireLapsedAndWithdrawn } = require('../domains/payments/utils/paymentLinkLifecycle');

const withdrawnSuperseded = (id) => {
  const link = linkOf(id);
  return link.status === 'cancelled' && link.cancelReason === 'superseded' && Boolean(link.remoteCancelPendingAt);
};

test('rule 12: the lifecycle pass withdraws the open link of a stay set aside', () => {
  const propertyId = freshProperty();
  const stay = addStay({ propertyId, kind: 'superseded', start: inDays(40), end: inDays(42) });
  const link = addLink(stay, { type: 'full' });
  const moved = retireLapsedAndWithdrawn(db, { now: new Date() });
  assert.ok(moved.some((l) => l.id === link));
  assert.ok(withdrawnSuperseded(link));
});

test('rule 12: the link of a devis whose stay was set aside goes with it; a link without provider id owes nothing', () => {
  const propertyId = freshProperty();
  const stay = addStay({ propertyId, kind: 'superseded', start: inDays(50), end: inDays(52) });
  const devisId = addStay({ propertyId, kind: 'devis', start: inDays(50), end: inDays(52), convertedReservationId: stay });
  const link = addLink(devisId, { providerLinkId: null });
  retireLapsedAndWithdrawn(db, { now: new Date() });
  const row = linkOf(link);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancelReason, 'superseded');
  assert.equal(row.remoteCancelPendingAt, null);
});
