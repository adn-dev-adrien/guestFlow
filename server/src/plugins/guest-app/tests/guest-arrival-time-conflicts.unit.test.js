// specs/guest-app/guest-app-arrival-time.md §3 « Edge cases » — the hour no longer listed answers 409 with the fresh hours, a validated arrival refuses, dates moved under an
// answer void it, a stay cancelled with a payment awaited, the English words of a guest who reads English.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');

const {
  db, fakeProvider, openArrival, orderRows, row,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';

test('an hour that is no longer listed: 409 with the fresh list, nothing written', async () => {
  const ctx = await openArrival();
  try {
    const refused = await ctx.call('POST', `${URL}/arrival-time`, { time: '21:00', payment: 'none' });
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'TIME_UNAVAILABLE']);
    assert.equal(refused.body.error.details.times.some((t) => t.time === '18:00'), true);
    assert.match(refused.body.error.message, /plus disponible/);
    assert.equal(row(ctx.stayId).checkInTime, '16:00');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_arrival_times WHERE reservationId = ?').get(ctx.stayId).n, 0);
  } finally { await ctx.close(); }
});

test('the arrival validated while the sheet is open: 409 « Votre arrivée est déjà enregistrée. », and the card is gone', async () => {
  const ctx = await openArrival();
  try {
    db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(new Date().toISOString(), ctx.stayId);
    const refused = await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none' });
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.message], [409, 'ARRIVAL_DONE', 'Votre arrivée est déjà enregistrée.']);
    // Early-late-booking rule 4 — the arrival part is gone, the card speaks of the departure only.
    assert.equal((await ctx.call('GET', `${URL}/me`)).body.data.arrivalTime.state, 'departure');
    const page = await ctx.call('GET', `${URL}/arrival-time`);
    assert.deepEqual([page.status, page.body.data.arrival], [200, null]);
  } finally { await ctx.close(); }
});

test('dates moved under an answer: the answer no longer counts, the card asks again (rule 22)', async () => {
  const ctx = await openArrival({ daysAhead: 2 });
  try {
    assert.equal((await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none' })).status, 200);
    assert.equal((await ctx.call('GET', `${URL}/me`)).body.data.arrivalTime.state, 'said');
    const moved = fx.addDaysToIsoDate(ctx.startDate, 1);
    db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(moved, fx.addDaysToIsoDate(moved, 3), ctx.stayId);
    const card = (await ctx.call('GET', `${URL}/me`)).body.data.arrivalTime;
    assert.equal(card.state, 'say', 'it asks again');
    assert.equal(card.time, '18:00', 'the hour shown is still the fiche’s');
  } finally { await ctx.close(); }
});

test('the operator changes the hour: the card shows the fiche’s hour and the answer is kept (rule 22)', async () => {
  const ctx = await openArrival();
  try {
    await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none' });
    db.prepare("UPDATE reservations SET checkInTime = '19:00' WHERE id = ?").run(ctx.stayId);
    const card = (await ctx.call('GET', `${URL}/me`)).body.data.arrivalTime;
    assert.deepEqual([card.state, card.title], ['said', 'Arrivée à 19 h · départ à 10 h']);
  } finally { await ctx.close(); }
});

test('a stay cancelled with a payment awaited: its order is cancelled and the payment is a conflict', async () => {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 'sejour.example.test' });
  try {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    const started = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(ctx.stayId);
    ctx.api.cancelOrdersOf(ctx.stayId);
    assert.equal(orderRows(ctx.stayId)[0].status, 'cancelled');
    const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(orderRows(ctx.stayId)[0].paymentLinkId);
    card.pay(link.providerLinkId);
    await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: 'pay_x', paidAt: new Date().toISOString() },
    });
    assert.equal(orderRows(ctx.stayId)[0].status, 'paid_conflict');
    assert.equal(row(ctx.stayId).checkInTime, '16:00');
  } finally { await ctx.close(); }
});

test('a guest who reads English gets English words: the hours, the notice, the card', async () => {
  const ctx = await openArrival();
  try {
    const list = await ctx.call('GET', `${URL}/arrival-time?lang=en`);
    assert.equal(list.body.data.arrival.times.find((t) => t.time === '18:00').label, '18:00');
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote?lang=en`, { time: '14:00' });
    assert.match(quote.body.data.nonRefundableNotice, /non-refundable/i);
    assert.equal(quote.body.data.noteLabel, 'Pay on arrival');
    const me = await ctx.call('GET', `${URL}/me?lang=en`);
    assert.equal(me.body.data.arrivalTime.title, 'What time do you expect to arrive?');
    const bad = await ctx.call('POST', `${URL}/arrival-time?lang=en`, { time: '99:99' });
    assert.equal(bad.status, 400);
  } finally { await ctx.close(); }
});
