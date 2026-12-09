// specs/guest-app/guest-app-bath-session-access.md rule 25 (loop December 2, guest-app-bath-demo-b1) — a card « Prolonger d'une heure » is refused rather than refunded:
// its payment link lapses at the cutoff (end − 15 min), so a payment never lands after it; too close to the cutoff, the quote says no card and a card extend is CARD_UNAVAILABLE.
const test = require('node:test');
const assert = require('node:assert/strict');
const { livePlugins } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

const GUEST = '/public/v1/guest';

async function withBath(fn) {
  const ctx = await startBath();
  try { await fn(ctx); } finally { await ctx.close(); }
}

// The fixture session runs 19:00-21:00: the cutoff is 20:45.
test('rule 19: asked at end − 20 min the card link lives 5 minutes, never past the cutoff; asked early it keeps its 30', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  move(ctx, DAY, '19:30');
  await ctx.open();
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' })).status, 200);
  assert.equal(ctx.minted[0].sale.validityMinutes, 30);
  move(ctx, DAY, '20:40');
  const late = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' });
  assert.equal(late.status, 200, JSON.stringify(late.body));
  assert.equal(ctx.minted[1].sale.validityMinutes, 5);
  const held = ctx.db.prepare('SELECT heldUntil FROM guest_orders WHERE id = ?').get(late.body.data.orderId).heldUntil;
  assert.equal(Date.parse(held) - ctx.clock.now.getTime(), 5 * 60 * 1000, 'the order is held no longer than its link');
  restore();
}));

test('rule 19: under 3 minutes from the cutoff the quote offers no card and a card extend is CARD_UNAVAILABLE; on site stays possible', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  move(ctx, DAY, '20:30');
  await ctx.open();
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend/quote`)).body.data.canPayCard, true, 'premise: 15 minutes before the cutoff');
  move(ctx, DAY, '20:43');
  const quote = await ctx.call('POST', `${GUEST}/session/extend/quote`);
  assert.equal(quote.status, 200);
  assert.equal(quote.body.data.canPayCard, false);
  const card = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' });
  assert.deepEqual([card.status, card.body.error && card.body.error.code], [409, 'CARD_UNAVAILABLE']);
  assert.equal(ctx.minted.length, 0, 'no link was minted');
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM guest_orders WHERE status = 'paid_conflict'").get().n, 0);
  assert.equal((await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'note' })).status, 200);
  restore();
}));

test('rule 25: an extension paid after its link lapsed (past the cutoff) is refunded for what happened — never as « plus disponible / plus libre »', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  move(ctx, DAY, '19:30');
  await ctx.open();
  const started = await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'card' });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  move(ctx, DAY, '20:50');
  ctx.state.extend = { ok: false, code: 'TOO_LATE', message: 'x' };
  const landed = ctx.api.orderPaid({ reservationId: null, ref: String(started.body.data.orderId), linkId: 1, amountCents: 4500, paidDate: DAY, paidAt: `${DAY}T18:50:00Z`, providerPaymentId: 'p1' });
  assert.notEqual(landed.effect, 'guest-order-paid');
  assert.match(JSON.stringify(landed), /après l’heure limite/);
  assert.doesNotMatch(JSON.stringify(landed), /plus disponible/);
  assert.equal(ctx.state.extended.length, 0);
  assert.equal(ctx.db.prepare('SELECT status FROM guest_orders WHERE id = ?').get(started.body.data.orderId).status, 'paid_conflict');
  const shown = (await ctx.call('GET', `${GUEST}/orders`)).body.data.orders.find((o) => o.id === started.body.data.orderId);
  assert.ok(shown.notices.length, 'the guest is told');
  for (const notice of shown.notices) assert.doesNotMatch(notice, /plus libre|no longer free/);
  await new Promise((resolve) => setImmediate(resolve));
  const push = JSON.stringify(ctx.pushes);
  assert.match(push, /après l’heure limite/);
  assert.doesNotMatch(push, /plus possible/);
  restore();
}));
