// specs/guest-app/guest-app.md rules 35, 36 (loop December 2 round 3, guest-app-stay-d3) and guest-app-arrival-time.md rule 47 — a paid_conflict
// order says one sentence with no reason to the guest, in both languages; the staff push carries the conflict's own reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const labels = require('../orderLabels');

const {
  db, fakeProvider, flush, openArrival, orderRows,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';
const linkOf = (order) => db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
const pay = (link, card) => {
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
};

test('rule 36: the conflict sentence names no reason, FR and EN', () => {
  assert.equal(labels.textOf('fr').conflict, 'Ce paiement n’a pas pu être utilisé : l’équipe vous rembourse.');
  assert.equal(labels.textOf('en').conflict, 'This payment could not be used: the team will refund you.');
});

test('arrival rule 47: hour already on the fiche — the guest reads no reason, the staff push says the fiche already held the hour', async () => {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 'sejour.example.test' });
  try {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    db.prepare("UPDATE reservations SET checkInTime = '14:00' WHERE id = ?").run(ctx.stayId);
    await pay(linkOf(orderRows(ctx.stayId)[0]), card);
    await flush();
    const order = orderRows(ctx.stayId)[0];
    const shown = (await ctx.call('GET', `${URL}/orders/${order.id}`)).body.data;
    assert.deepEqual(shown.notices, ['Ce paiement n’a pas pu être utilisé : l’équipe vous rembourse.']);
    assert.doesNotMatch(JSON.stringify(shown), /créneau n’était plus libre/);
    const push = ctx.pushes.filter((p) => p.key === 'guest-orders').at(-1);
    assert.match(push.payload.body, /heure déjà enregistrée sur la fiche/);
    assert.doesNotMatch(push.payload.body, /plus disponible/);
  } finally {
    await ctx.close();
  }
});
