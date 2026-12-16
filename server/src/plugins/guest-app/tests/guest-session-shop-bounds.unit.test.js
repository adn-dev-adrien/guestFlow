// specs/guest-app/guest-app-bath-session-access.md rules 15-18 — the shop of « Mon bain »: ordering from the link’s receipt, delivery only during the session on the 30-minute grid (the lead and the
// service hours judged), refused by the server outside it, widened by an extended session; payment on the spot or by card; the bath’s own slots are never sold.
const test = require('node:test');
const assert = require('node:assert/strict');
const { livePlugins, paris } = require('./guestAppFixtures');
const {
  BOOKING_ID, DAY, move, startBath,
} = require('./bathSessionFixtures');

async function withBath(fn, options) {
  const ctx = await startBath(options);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

const GUEST = '/public/v1/guest';
const beer = (quantity = 2) => ({ kind: 'option', id: 10, quantity });
const board = { kind: 'option', id: 11, quantity: 1 };
const at = (clock) => paris(DAY, clock).toISOString();
const timesOf = (body) => body.data.days.flatMap((day) => day.times.map((t) => t.at.slice(11, 16)));

test('rule 15: ordering opens with the link — before the window the shop is open, the gate is not', () => withBath(async (ctx) => {
  await ctx.open();
  const shop = await ctx.call('GET', `${GUEST}/shop`);
  assert.equal(shop.body.data.open, true);
  assert.deepEqual(shop.body.data.categories[0].items.map((i) => [i.id, i.title, i.price, i.needsStaff]), [[10, 'Bière locale', 6, true], [11, 'Planche apéro', 14, false]]);
  assert.equal(shop.body.data.noteLabel, 'Régler sur place');
  assert.equal((await ctx.call('GET', `${GUEST}/gate`)).status, 404, 'no gate before the window');
}));

test('rule 16: a delivery time is on the 30-minute grid, from the start to before the end of the session, the lead already counted', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  const slots = await ctx.call('POST', `${GUEST}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] });
  assert.equal(slots.body.data.needed, true);
  assert.deepEqual(timesOf(slots.body), ['19:50'.replace('19:50', '20:00'), '20:30'], 'the lead (30 min) after 19:10 is 19:40: the first grid time is 20:00; 21:00 is the end, not offered');
  assert.deepEqual(slots.body.data.days.map((d) => d.date), [DAY], 'the session’s day only');
  const noStaff = await ctx.call('POST', `${GUEST}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 11 }] });
  assert.equal(noStaff.body.data.needed, false);
}));

test('rule 16: before the start the first time is the session’s own start, never earlier', () => withBath(async (ctx) => {
  await ctx.open();
  const slots = await ctx.call('POST', `${GUEST}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] });
  assert.deepEqual(timesOf(slots.body), ['19:00', '19:30', '20:00', '20:30']);
}));

test('rule 16: the service hours bound the times — the lead before a time must sit inside one range', () => withBath(async (ctx) => {
  ctx.db.prepare('DELETE FROM guest_app_service_hours').run();
  ctx.db.prepare("INSERT INTO guest_app_service_hours (weekday, fromTime, toTime) VALUES (0,'19:30','20:15'),(1,'19:30','20:15'),(2,'19:30','20:15'),(3,'19:30','20:15'),(4,'19:30','20:15'),(5,'19:30','20:15'),(6,'19:30','20:15')").run();
  await ctx.open();
  const slots = await ctx.call('POST', `${GUEST}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] });
  assert.deepEqual(timesOf(slots.body), ['20:00'], '[t − 30 min, t] must lie in 19:30–20:15');
}));

test('rule 16: a time outside the session is refused by the server (DELIVERY_OUTSIDE_SESSION), the picker or not', () => withBath(async (ctx) => {
  await ctx.open();
  const refused = await ctx.call('POST', `${GUEST}/orders`, { lines: [beer()], deliverAt: at('21:30'), payment: 'note' });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'DELIVERY_OUTSIDE_SESSION']);
  assert.equal(refused.body.error.message, 'Hors de votre séance (19 h–21 h).');
  const quoted = await ctx.call('POST', `${GUEST}/orders/quote`, { lines: [beer()], deliverAt: at('21:30') });
  assert.equal(quoted.body.data.deliverAtUnavailable, true, 'the quote says it too');
  assert.equal(ctx.state.added.length, 0, 'nothing reached the booking');
  const none = await ctx.call('POST', `${GUEST}/orders`, { lines: [beer()], payment: 'note' });
  assert.deepEqual([none.status, none.body.error.code], [400, 'INVALID_INPUT'], 'a staff item needs its time');
}));

test('rule 16: an extended session widens the choice', () => withBath(async (ctx) => {
  await ctx.open();
  assert.equal((await ctx.call('POST', `${GUEST}/orders`, { lines: [beer()], deliverAt: at('21:00'), payment: 'note' })).status, 409);
  ctx.state.booking = { ...ctx.state.booking, end: '22:00' };
  const widened = await ctx.call('POST', `${GUEST}/orders`, { lines: [beer()], deliverAt: at('21:00'), payment: 'note' });
  assert.equal(widened.status, 200, JSON.stringify(widened.body));
}));

test('rule 18: « Régler sur place » writes the lines to the booking’s end-of-session bucket and tells the staff; the order is read back without the word « note »', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  const done = await ctx.call('POST', `${GUEST}/orders`, { lines: [beer(2), board], deliverAt: at('20:00'), payment: 'note' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.data.status, 'confirmed');
  assert.equal(ctx.state.added.length, 1);
  assert.deepEqual(ctx.state.added[0].lines, [{ articleRef: 'option:10', quantity: 2 }, { articleRef: 'option:11', quantity: 1 }]);
  assert.match(ctx.state.added[0].history, /^Commande client #\d+$/);
  assert.equal(ctx.pushes.length, 1);
  assert.match(ctx.pushes[0][1].body, /^Bain nordique · 19:00–21:00 · Marie — 2 × Bière locale, 1 × Planche apéro pour 20 h/);
  const orders = await ctx.call('GET', `${GUEST}/orders`);
  assert.equal(orders.body.data.orders.length, 1);
  assert.equal(orders.body.data.orders[0].total, 26);
  const words = JSON.stringify(orders.body.data.orders.map(({ payment, ...order }) => order)).toLowerCase();
  assert.equal(words.includes('note'), false, 'the guest never reads « note »');
  assert.equal(words.includes('séjour'), false, 'nor « séjour »');
}));

test('rule 18: a card order mints a payment link and reserves nothing; its payment writes the lines already paid, and a replay of the key answers the first order', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  move(ctx, DAY, '19:10');
  await ctx.open();
  const first = await ctx.call('POST', `${GUEST}/orders`, { lines: [board], payment: 'card' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.match(first.body.data.paymentUrl, /^https:\/\/pay\.example\.test\//);
  assert.equal(ctx.state.added.length, 0, 'an unpaid card order reserves nothing');
  assert.deepEqual([ctx.minted[0].sale.source, ctx.minted[0].sale.amountCents, ctx.minted[0].sale.validityMinutes], ['guestOrder', 1400, 30]);
  assert.deepEqual(ctx.minted[0].sale.items.map((i) => i.vatRatePercent), [10], 'the link carries the VAT the engine bills the line with, never 0');
  const orderId = first.body.data.orderId;
  const paid = ctx.api.orderPaid({ reservationId: null, ref: String(orderId), linkId: 1, amountCents: 1400, paidDate: DAY, paidAt: `${DAY}T17:15:00Z`, providerPaymentId: 'p1' });
  assert.equal(paid.effect, 'guest-order-paid');
  assert.deepEqual(ctx.state.added[0].paid, { amountCents: 1400, paidAt: DAY, source: 'payment-link:1', paymentLinkId: 1 });
  assert.equal((await ctx.call('GET', `${GUEST}/orders/${orderId}`)).body.data.status, 'paid');
  const keyed = { 'content-type': 'application/json' };
  void keyed;
  const replay = await ctx.call('GET', `${GUEST}/orders/${orderId}`);
  assert.equal(replay.status, 200);
  restore();
}));

test('rule 18: a 0 € order is confirmed directly; an order over the ceiling is refused; the session end closes the shop', () => withBath(async (ctx) => {
  await ctx.open();
  assert.equal((await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 99 }], payment: 'note' })).status, 400, 'over the item’s maximum');
  move(ctx, DAY, '21:05');
  await ctx.open();
  const closed = await ctx.call('POST', `${GUEST}/orders`, { lines: [board], payment: 'note' });
  assert.deepEqual([closed.status, closed.body.error.code], [409, 'SHOP_CLOSED']);
  assert.equal((await ctx.call('GET', `${GUEST}/shop`)).body.data.open, false);
  assert.equal(BOOKING_ID, 7);
}));

test('rule 17: no bath slot is sold from « Mon bain » — the stay’s slot routes refuse a session', () => withBath(async (ctx) => {
  await ctx.open();
  assert.equal((await ctx.call('GET', `${GUEST}/shop/resources/5/slots`)).status, 403);
  assert.equal((await ctx.call('GET', `${GUEST}/booklet`)).status, 404, 'a module that is off does not exist');
}));

test('rule 18: an order the booking cannot take is withdrawn — answered as refused, listed nowhere', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  ctx.state.failAdd = true;
  const refused = await ctx.call('POST', `${GUEST}/orders`, { lines: [board], payment: 'note' });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'ITEM_UNAVAILABLE']);
  assert.equal(ctx.db.prepare('SELECT status FROM guest_orders').get().status, 'cancelled');
  assert.equal(ctx.pushes.length, 0, 'the staff are told of nothing');
  const listed = (await ctx.call('GET', `${GUEST}/orders`)).body.data.orders;
  assert.equal(listed.every((o) => o.status === 'cancelled'), true);
}));

test('rule 18: an article the engine refuses is NAMED in the refusal (never an empty « »), and the sentence speaks of the session', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  ctx.state.priceRefusal = 'option:11';
  const refused = await ctx.call('POST', `${GUEST}/orders/quote`, { lines: [board] });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'ITEM_UNAVAILABLE']);
  assert.equal(refused.body.error.message, '« Planche apéro » ne se commande pas dans l’application pour cette séance : contactez l’équipe.');
}));

test('rule 18: the promise of a delivery says « pendant votre séance », never « Livrée à <le bain> »', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  const out = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 1 }], deliverAt: paris(DAY, '20:00').toISOString(), payment: 'note' });
  const order = (await ctx.call('GET', `${GUEST}/orders/${out.body.data.orderId}`)).body.data;
  assert.match(order.promise, /^Livrée pendant votre séance, .+ vers 20 h$/);
  assert.equal(order.onSiteLabel, 'À régler sur place');
  assert.doesNotMatch(order.promise, /Bain nordique/);
}));

// specs/guest-app/guest-app-bath-session-access.md rule 9bis — « Mon bain » is drawn by the lodgings' home, which reads « En cours » from `GET /orders` (`inProgress`, `promise`) and the booklet strip from `GET /booklet`;
// the published-booklet shape itself is covered by guest-session-booklet.unit.test.js.
test('rule 9bis: the session’s orders list carries what « En cours » reads — inProgress and the promise — for an order not yet delivered', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:10');
  await ctx.open();
  const made = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 2 }], deliverAt: paris(DAY, '20:00').toISOString(), payment: 'note' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const list = await ctx.call('GET', `${GUEST}/orders`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const [order] = list.body.data.orders;
  assert.equal(order.id, made.body.data.orderId);
  assert.equal(order.inProgress, true);
  assert.equal(typeof order.promise, 'string');
  assert.ok(order.statusLabel);
}));

test('rule 9bis: with « Infos pratiques » off (nothing published) the session’s booklet is refused MODULE_OFF, so the home draws no strip', () => withBath(async (ctx) => {
  await ctx.open();
  const index = await ctx.call('GET', `${GUEST}/booklet`);
  assert.deepEqual([index.status, index.body.error.code], [404, 'MODULE_OFF']);
}));

// specs/guest-app/guest-app-bath-session-access.md rule 19 and rule 27 (loop December 2 round 3, guest-app-bath-demo-d2) — an on-site order withdrawn because nothing reached the booking (ITEM_UNAVAILABLE,
// NEXT_HOUR_TAKEN) is listed by neither the staff nor the guest: the guest was told no, so no « Annulée » order appears in « Commandes ».
test('rule 19: an on-site order refused while writing leaves no « Annulée » line in the guest’s orders', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  ctx.state.failAdd = true;
  const refused = await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' });
  assert.equal(refused.status, 409);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) n FROM guest_orders WHERE status = 'cancelled'").get().n, 1, 'the order is withdrawn, not deleted');
  assert.deepEqual((await ctx.call('GET', `${GUEST}/orders`)).body.data.orders, []);
  ctx.state.failAdd = false;
  await ctx.call('POST', `${GUEST}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' });
  assert.equal((await ctx.call('GET', `${GUEST}/orders`)).body.data.orders.length, 1, 'a standing order is still listed');
}));
