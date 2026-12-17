const test = require('node:test');
const assert = require('node:assert/strict');

const { db, inDays, freshProperty, addStay, addLink, linkOf } = require('./datesTakenFixture');
const devisModel = require('../domains/devis/models/devisModel');
const paymentLinksModel = require('../domains/payments/models/paymentLinksModel');
const { processPaidLink } = require('../domains/payments/utils/paymentPollRunner');

// specs/payments/payment-link-lifecycle.md rule 72: the `paid` flip and the booking it triggers commit together.
const paid = { paid: true, paymentId: 'pay_atomic', paidAt: new Date().toISOString() };
const run = (link, recordPayment) => processPaidLink({
  database: db, devisModel, paymentLinksModel, link: paymentLinksModel.findById(link), paidPayment: paid,
  checkConflict: () => false, sendConfirmation: async () => {}, notifyPaidAfterCancel: async () => {}, emitPluginEvent: () => {}, recordPayment,
});

test('a booking that throws leaves the link open; the next call books it', async () => {
  const propertyId = freshProperty();
  const stay = addStay({ propertyId, start: inDays(200), end: inDays(203) });
  const link = addLink(stay, { type: 'deposit' });
  await assert.rejects(run(link, () => { throw new Error('boom'); }), /boom/);
  assert.equal(linkOf(link).status, 'open');
  const booked = [];
  const out = await run(link, (args) => { booked.push(args); });
  assert.equal(linkOf(link).status, 'paid');
  assert.equal(booked.length, 1);
  assert.notEqual(out.effect, 'already-processed');
});
