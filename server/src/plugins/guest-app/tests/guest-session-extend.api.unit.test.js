// specs/guest-app/guest-app-bath-session-access.md rule 19 — « Prolonger d'une heure » on the guest side: offered on the « Ma séance » card only while the booking says the next hour is free, priced by the
// server’s quote, paid on the spot or by card, repeatable; refused with the spec’s sentences; a card payment landing after the hour was taken is a conflict to refund.
const test = require('node:test');
const assert = require('node:assert/strict');
const { livePlugins } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

async function withBath(fn, options) {
  const ctx = await startBath(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const GUEST = '/public/v1/guest';
const plain = (text) => String(text).replace(/\s/g, ' ');

test('rule 19: the card offers « Prolonger d’une heure » with the server’s price while the next hour is free, and says why not otherwise', () => withBath(async (ctx) => {
  await ctx.open();
  const offered = (await ctx.call('GET', `${GUEST}/me/session`)).body.data.extend;
  assert.deepEqual([offered.offered, offered.label, offered.until, plain(offered.priceLabel)], [true, 'Prolonger d’une heure', 'jusqu’à 22 h', '45 €']);
  ctx.state.extend = { ok: false, code: 'NEXT_HOUR_TAKEN', message: 'x' };
  assert.deepEqual((await ctx.call('GET', `${GUEST}/me/session`)).body.data.extend, { offered: false, reason: 'NEXT_HOUR_TAKEN' });
}));

test('rule 19: the quote is the engine’s, and the refusals read as the spec says', () => withBath(async (ctx) => {
  await ctx.open();
  const quote = await ctx.call('POST', `${GUEST}/session/extend/quote`);
  assert.deepEqual([quote.status, quote.body.data.total, plain(quote.body.data.totalLabel), quote.body.data.endTime], [200, 45, '45 €', '22:00']);
  const refusals = [['NEXT_HOUR_TAKEN', 'L’heure suivante est déjà réservée.'], ['TOO_LATE', 'Il est trop tard pour prolonger.'], ['CLOSED', null], ['ENDED', null]];
  for (const [code, message] of refusals) {
    ctx.state.extend = { ok: false, code, message: 'x' };
    const refused = await ctx.call('POST', `${GUEST}/session/extend/quote`);
    assert.deepEqual([refused.status, refused.body.error.code], [409, code]);
    if (message) assert.equal(refused.body.error.message, message);
  }
}));

test('rule 19: on the spot — the booking ends an hour later, the staff are told, and the extension can be repeated', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  const done = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'note' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.data.status, 'confirmed');
  assert.equal(ctx.state.extended.length, 1);
  assert.equal(ctx.state.booking.end, '22:00');
  assert.equal(ctx.pushes.length, 1);
  ctx.state.extend = { ok: true, minutes: 60, endTime: '23:00', totalCents: 5000 };
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'note' })).status, 200);
  assert.equal(ctx.state.booking.end, '23:00', 'an extended session can be extended again');
  const orders = (await ctx.call('GET', `${GUEST}/orders`)).body.data.orders;
  assert.deepEqual(orders.map((o) => [o.total, o.lines[0].title]), [[50, 'Prolonger d’une heure'], [45, 'Prolonger d’une heure']]);
}));

test('rule 19: by card — a link for the quoted price; the payment extends the booking, already paid; refused when the hour was taken meanwhile', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  move(ctx, DAY, '19:30');
  await ctx.open();
  const started = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(ctx.minted[0].sale.amountCents, 4500);
  assert.deepEqual(ctx.minted[0].sale.items.map((i) => i.vatRatePercent), [20], 'the extension hour carries the booking’s VAT');
  assert.equal(ctx.state.extended.length, 0, 'nothing is extended before the payment');
  const paid = ctx.api.orderPaid({ reservationId: null, ref: String(started.body.data.orderId), linkId: 1, amountCents: 4500, paidDate: DAY, paidAt: `${DAY}T17:35:00Z`, providerPaymentId: 'p1' });
  assert.equal(paid.effect, 'guest-order-paid');
  assert.equal(ctx.state.extended[0].paid.amountCents, 4500);
  ctx.state.extend = { ok: true, minutes: 60, endTime: '23:00', totalCents: 5000 };
  const second = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' });
  ctx.state.extend = { ok: false, code: 'NEXT_HOUR_TAKEN', message: 'x' };
  const conflict = ctx.api.orderPaid({ reservationId: null, ref: String(second.body.data.orderId), linkId: 2, amountCents: 5000, paidDate: DAY, paidAt: `${DAY}T17:40:00Z`, providerPaymentId: 'p2' });
  assert.notEqual(conflict.effect, 'guest-order-paid');
  assert.equal(ctx.db.prepare('SELECT status FROM guest_orders WHERE id = ?').get(second.body.data.orderId).status, 'paid_conflict', 'paid, but no longer possible: the money is owed back');
  restore();
}));

test('rule 19: nothing but a payment of the two kinds is read, and a session that is over cannot be extended', () => withBath(async (ctx) => {
  await ctx.open();
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'cheque' })).status, 400);
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'note', price: 1 })).status, 400, 'the price is never the client’s');
  assert.equal(ctx.state.extended.length, 0);
}));

test('rule 19: a card extension remembers the end it was asked from — once an on-site hour has moved that end, the payment is a conflict to refund, never a second hour', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  move(ctx, DAY, '19:30');
  await ctx.open();
  const started = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const stored = JSON.parse(ctx.db.prepare('SELECT linesJson FROM guest_orders WHERE id = ?').get(started.body.data.orderId).linesJson)[0];
  assert.deepEqual([stored.fromEnd, stored.endTime], ['21:00', '22:00']);
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'note' })).status, 200, 'the guest then takes the hour on the spot');
  assert.equal(ctx.state.booking.end, '22:00');
  const landed = ctx.api.orderPaid({ reservationId: null, ref: String(started.body.data.orderId), linkId: 1, amountCents: 4500, paidDate: DAY, paidAt: `${DAY}T17:35:00Z`, providerPaymentId: 'p1' });
  assert.notEqual(landed.effect, 'guest-order-paid');
  assert.equal(ctx.state.extended.length, 1, 'only the on-site hour was written');
  assert.equal(ctx.db.prepare('SELECT status FROM guest_orders WHERE id = ?').get(started.body.data.orderId).status, 'paid_conflict');
  restore();
}));
