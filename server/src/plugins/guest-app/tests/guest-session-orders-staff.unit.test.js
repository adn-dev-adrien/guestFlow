// specs/guest-app/guest-app-bath-session-access.md rules 19, 21 — what the staff read of the orders of « Mon bain »: the session (« Bain nordique · 19:00–21:00 · Marie ») in place of the lodging,
// « Hors séance » when a moved booking leaves a delivery outside its hours, the planning card, and no order for an extension (it sold nothing to prepare).
const test = require('node:test');
const assert = require('node:assert/strict');
const { paris } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

async function withBath(fn) {
  const ctx = await startBath();
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const GUEST = '/public/v1/guest';
const ADMIN = '/api/guest-app';

async function orderOnSite(ctx) {
  move(ctx, DAY, '19:10');
  await ctx.open();
  const out = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 2 }], deliverAt: paris(DAY, '20:00').toISOString(), payment: 'note' });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  return out.body.data.orderId;
}

test('rule 21: the staff orders page names the session and the first name in place of the lodging', () => withBath(async (ctx) => {
  const id = await orderOnSite(ctx);
  const staff = await ctx.call('GET', `${ADMIN}/orders`, null, { cookie: null });
  const row = staff.body.orders.find((o) => o.id === id);
  assert.deepEqual([row.lodging, row.guest, row.resourceBookingId, row.canCancel, row.canMarkDelivered], ['Bain nordique · 19:00–21:00', 'Marie', 7, false, true]);
  assert.equal(row.outsideStay, undefined);
  assert.equal(row.paymentLabel, 'Sur la note');
}));

test('rule 21: a booking moved by the team leaves the delivery « Hors séance » — shown, never moved', () => withBath(async (ctx) => {
  const id = await orderOnSite(ctx);
  ctx.state.booking = { ...ctx.state.booking, start: '10:00', end: '12:00' };
  const row = (await ctx.call('GET', `${ADMIN}/orders`, null, { cookie: null })).body.orders.find((o) => o.id === id);
  assert.deepEqual([row.outsideStay, row.outsideStayLabel], [true, 'Hors séance : à replanifier']);
  assert.equal(ctx.db.prepare('SELECT deliverAt FROM guest_orders WHERE id = ?').get(id).deliverAt, paris(DAY, '20:00').toISOString(), 'no automatic move');
}));

test('rule 21: the planning day carries the card with the session as its lodging', () => withBath(async (ctx) => {
  await orderOnSite(ctx);
  const cards = (await ctx.call('GET', `${ADMIN}/planning/order-cards?from=${DAY}&to=${DAY}`, null, { cookie: null })).body.days;
  assert.deepEqual(cards.map((d) => [d.date, d.cards[0].lodging, d.cards[0].guest, d.cards[0].time]), [[DAY, 'Bain nordique · 19:00–21:00', 'Marie', '20:00']]);
}));

test('rule 19: an extension is no order for the staff to prepare', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  await ctx.call('POST', `${GUEST}/session/extend`, { payment: 'note' });
  assert.deepEqual((await ctx.call('GET', `${ADMIN}/orders?status=all`, null, { cookie: null })).body.orders, []);
}));
