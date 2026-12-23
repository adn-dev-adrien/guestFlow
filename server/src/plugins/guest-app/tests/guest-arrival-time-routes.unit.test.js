// specs/guest-app/guest-app-arrival-time.md rules 1-4, 5, 11-14, 22-24 — the card, the hours, the quote and the save of an hour, through the real routes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');

const { db, earlyLine, flush, openArrival, row } = fx;

const URL = '/public/v1/guest';

test('the card is « to say » in the window, the hours come from the lodging with what each adds now', async () => {
  const ctx = await openArrival();
  try {
    const me = await ctx.call('GET', `${URL}/me`);
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.data.arrivalTime.state, 'say');
    assert.equal(me.body.data.arrivalTime.time, '16:00');
    const list = await ctx.call('GET', `${URL}/arrival-time`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const byTime = Object.fromEntries(list.body.data.arrival.times.map((t) => [t.time, t]));
    assert.equal(byTime['16:00'].state, 'included');
    assert.equal(byTime['20:00'].state, 'included');
    assert.equal(byTime['21:00'], undefined, 'nothing past the lodging’s latest arrival');
    assert.equal(byTime['14:00'].state, 'early');
    assert.ok(byTime['14:00'].surcharge > 0 && /€/.test(byTime['14:00'].surchargeLabel), JSON.stringify(byTime['14:00']));
    assert.equal(byTime['17:00'].surchargeLabel, null);
  } finally { await ctx.close(); }
});

test('a late hour is written at once, the answer is kept, the staff is pushed once and re-saving the same hour pushes nothing', async () => {
  const ctx = await openArrival();
  try {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:00' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.deepEqual([quote.body.data.total, quote.body.data.canNote, quote.body.data.bath], [0, false, null]);
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(row(ctx.stayId).checkInTime, '18:00');
    await fx.flush();
    const pushes = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.equal(pushes.length, 1);
    assert.match(pushes[0].payload.body, /16 h → 18 h/);
    assert.equal(pushes[0].payload.url, `/reservations/${ctx.stayId}`);
    const me = await ctx.call('GET', `${URL}/me`);
    assert.deepEqual([me.body.data.arrivalTime.state, me.body.data.arrivalTime.title], ['said', 'Arrivée à 18 h · départ à 10 h']);
    await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none' });
    await flush();
    assert.equal(ctx.pushes.filter((p) => p.key === 'guest-arrival-time').length, 1, 'rule 24: the same hour again pushes nothing');
  } finally { await ctx.close(); }
});

test('a first answer equal to the planned hour pushes « Arrivée confirmée »', async () => {
  const ctx = await openArrival();
  try {
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '16:00', payment: 'none' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await flush();
    const [push] = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.match(push.payload.body, /Arrivée confirmée à 16 h/);
  } finally { await ctx.close(); }
});

test('an early hour asks to be paid: refused without a payment, written on the note with its line when accepted', async () => {
  const ctx = await openArrival();
  try {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const { total, canNote, nonRefundableNotice, noteLabel } = quote.body.data;
    assert.ok(total > 0 && canNote && nonRefundableNotice && noteLabel);
    const none = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'none' });
    assert.equal(none.status, 400);
    const stale = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'note', acceptedTotal: total + 1 });
    assert.deepEqual([stale.status, stale.body.error.code], [409, 'PRICE_CHANGED']);
    const done = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'note', acceptedTotal: total });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(row(ctx.stayId).checkInTime, '14:00');
    assert.equal(Number(earlyLine(ctx.stayId).inComplement), 1);
    await flush();
    const [push] = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.match(push.payload.body, /14 h/);
    assert.match(push.payload.body, /Supplément .*sur la note/);
  } finally { await ctx.close(); }
});

// specs/guest-app/guest-app-early-late-booking.md rules 2-3, 16 — before J-2 the card is « to choose », closable, and the hours are bookable and refundable.
test('before J-2 the card asks « choose », closable, and a booked hour says it is refundable', async () => {
  const ctx = await openArrival({ daysAhead: 4, now: fx.wallClockToDate(fx.addDaysToIsoDate(fx.todayIso(), 0), '12:00') });
  try {
    const me = await ctx.call('GET', `${URL}/me`);
    assert.deepEqual([me.body.data.arrivalTime.state, me.body.data.arrivalTime.closable], ['choose', true]);
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:00' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.match(quote.body.data.refundNotice, /remboursable jusqu’au/);
  } finally { await ctx.close(); }
  assert.ok(db);
});
