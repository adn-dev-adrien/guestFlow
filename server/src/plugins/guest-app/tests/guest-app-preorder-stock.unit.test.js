/**
 * specs/emails/stay-app-from-booking.md rules 3bis-3e — an app order taken before J-7 of its stay is a pre-order: it holds no
 * unit and the count is not judged; from J-7 it holds like any arrival order, and the staff is told once when it takes more than is left.
 */
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestOrderFixtures');

const {
  addOption, db, isoPlus, openOrdering, seedStay, sell,
} = fx;

let nextId = 1200;
async function tracked(call, quantity) {
  nextId += 1;
  const id = addOption({ id: nextId, title: `Cidre ${nextId}`, price: 6 });
  sell('option', id);
  assert.equal((await call('PUT', `/api/guest-app/items/option/${id}`, { stockTracked: true, stockQuantity: quantity })).status, 200);
  return id;
}
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
const at = (offsetDays) => new Date(`${isoPlus(offsetDays)}T10:00:00+01:00`);
const order = (call, id, quantity) => call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id, quantity }], payment: 'note' });
const left = async (call, id) => (await call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items).find((i) => i.id === id).stock;
const stockOf = (id) => db.prepare("SELECT stockQuantity FROM guest_app_items WHERE kind = 'option' AND itemId = ?").get(id).stockQuantity;
// The stays of the earlier tests share the database: a push is read by its article.
const shortPushes = (pushes, id) => pushes.filter((p) => /^Précommande sans stock/.test(p.payload.title) && p.payload.body.includes(`Cidre ${id} `));

function withStay(name, fn, { start = 20 } = {}) {
  test(name, async () => {
    const stayId = seedStay({ start, end: start + 3, checkedIn: 0 });
    const ctx = await openOrdering(stayId, { guestHost: 'sejour.example.test' });
    try {
      await fn({ stayId, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

withStay('rule 3bis: a pre-order holds nothing and is not judged on the count, before J-7', async ({ call }) => {
  const id = await tracked(call, 2);
  assert.equal(await left(call, id), undefined, 'no « Plus que N » before J-7');
  const first = await order(call, id, 5);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(await left(call, id), undefined);
  assert.equal(stockOf(id), 2, 'nothing counted');
});

withStay('rule 3ter: an article switched « En rupture » still refuses a pre-order', async ({ call }) => {
  const id = await tracked(call, 5);
  await call('PUT', `/api/guest-app/items/option/${id}`, { soldOut: true });
  const res = await order(call, id, 1);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'OUT_OF_STOCK');
});

withStay('rules 3quater-3e: at J-7 the pre-order holds, the staff is told once when it is short, the order stands', async ({ call, api, clock, pushes }) => {
  const id = await tracked(call, 2);
  await order(call, id, 3);
  api.sweepStock();
  await tick();
  assert.equal(shortPushes(pushes, id).length, 0, 'before J-7: nothing');
  clock.now = at(13);
  api.sweepStock();
  await tick();
  const told = shortPushes(pushes, id);
  assert.equal(told.length, 1);
  assert.match(told[0].payload.body, new RegExp(`^Précommande sans stock : Cidre ${id} ×3 — séjour \\d+, arrivée le \\d{1,2} `));
  assert.equal((await left(call, id)).soldOut, true, 'it holds now: nothing is left');
  api.sweepStock();
  await tick();
  assert.equal(shortPushes(pushes, id).length, 1, 'idempotent: once per order');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_orders WHERE status = ?').get('confirmed').n >= 1, true, 'the order stands');
});

withStay('rule 3quater: a pre-order that fits takes its units at J-7 without any push', async ({ call, api, clock, pushes }) => {
  const id = await tracked(call, 10);
  await order(call, id, 3);
  clock.now = at(13);
  api.sweepStock();
  await tick();
  assert.equal(shortPushes(pushes, id).length, 0);
  assert.equal((await left(call, id)).left, 7);
});

withStay('rule 3e: of two pre-orders reaching J-7 together, only the one past the stock is told', async ({ call, api, clock, pushes }) => {
  const id = await tracked(call, 3);
  await order(call, id, 2);
  await order(call, id, 2);
  clock.now = at(13);
  api.sweepStock();
  await tick();
  assert.equal(shortPushes(pushes, id).length, 1, 'the first fits, the second does not');
});

withStay('rule 3e: an order taken inside J-7 is never told as a pre-order', async ({ call, api, clock, pushes }) => {
  const id = await tracked(call, 2);
  await order(call, id, 1);
  clock.now = at(14);
  await order(call, id, 1);
  assert.equal((await call('PUT', `/api/guest-app/items/option/${id}`, { stockTracked: true, stockQuantity: 1 })).status, 200);
  api.sweepStock();
  await tick();
  assert.equal(shortPushes(pushes, id).length, 1, 'only the pre-order is told; the order taken inside J-7 was judged when taken');
});

withStay('rule 3quater: a stay moved inside J-7 converts at once, on the core event', async ({ call, api, stayId, pushes }) => {
  const id = await tracked(call, 1);
  await order(call, id, 2);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(isoPlus(5), isoPlus(8), stayId);
  api.reconcileStock(stayId);
  await tick();
  assert.equal(shortPushes(pushes, id).length, 1);
});

withStay('rule 3quater: a stay cancelled before J-7 never touched the stock', async ({ call, api, stayId, clock, pushes }) => {
  const id = await tracked(call, 1);
  await order(call, id, 2);
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(stayId);
  api.reconcileStock(stayId);
  clock.now = at(13);
  api.sweepStock();
  await tick();
  assert.equal(shortPushes(pushes, id).length, 0);
  assert.equal(stockOf(id), 1);
});
