// specs/guest-app/guest-app-bath-session-access.md rule 26 (loop December 2 round 2, guest-app-bath-demo-c1, -c2; completes rule 19) — the ask carries the end the guest was shown: a session that moved since the quote (a second phone, the desk)
// is refused with EXTENSION_STALE and nothing written; so is an ask without the end (an old cached bundle). The sheet then asks again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { livePlugins } = require('./guestAppFixtures');
const { DAY, move, startBath } = require('./bathSessionFixtures');

const GUEST = '/public/v1/guest';
const EXTEND = `${GUEST}/session/extend`;

async function withBath(fn) {
  const ctx = await startBath();
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

test('rule 26: an ask whose shown end is no longer the quote’s end is refused (409 EXTENSION_STALE), nothing extended, no order', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  const shown = (await ctx.call('POST', `${EXTEND}/quote`)).body.data.endTime;
  assert.equal(shown, '22:00');
  ctx.state.extend = { ok: true, minutes: 60, endTime: '23:00', totalCents: 5000, vatRate: 20 };
  const stale = await ctx.call('POST', EXTEND, { payment: 'note', endTime: shown });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'EXTENSION_STALE');
  assert.equal(stale.body.error.message, 'La séance a changé : voici la nouvelle proposition.');
  assert.equal(ctx.state.extended.length, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) n FROM guest_orders').get().n, 0);
  const fresh = (await ctx.call('POST', `${EXTEND}/quote`)).body.data.endTime;
  assert.equal((await ctx.call('POST', EXTEND, { payment: 'note', endTime: fresh })).status, 200, 'the new proposal, shown and confirmed, goes through');
}));

test('rule 26: the card path is refused alike, before any link is minted', () => withBath(async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  try {
    move(ctx, DAY, '19:30');
    await ctx.open();
    ctx.state.extend = { ok: true, minutes: 60, endTime: '23:00', totalCents: 5000, vatRate: 20 };
    const stale = await ctx.call('POST', EXTEND, { payment: 'card', endTime: '22:00' });
    assert.equal(stale.body.error.code, 'EXTENSION_STALE');
    assert.equal(ctx.minted.length, 0);
  } finally {
    restore();
  }
}));

test('rule 26: an ask without the shown end is refused too (an old cached bundle re-quotes)', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  const refused = await ctx.call('POST', EXTEND, { payment: 'note' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'EXTENSION_STALE');
  assert.equal(ctx.state.extended.length, 0);
}));

test('rule 26: an on-site order withdrawn after its refused commit is not replayed as confirmed by the same key (ORDER_KEY_SPENT)', () => withBath(async (ctx) => {
  move(ctx, DAY, '19:30');
  await ctx.open();
  const shown = (await ctx.call('POST', `${EXTEND}/quote`)).body.data.endTime;
  const send = async () => {
    const res = await fetch(`${ctx.base}${EXTEND}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ctx.cookies.value, 'Idempotency-Key': 'key-extend-0001' },
      body: JSON.stringify({ payment: 'note', endTime: shown }),
    });
    return { status: res.status, body: await res.json() };
  };
  // A withdrawn order (what a refused commit leaves) replayed with its key.
  const done = await send();
  assert.equal(done.status, 200);
  ctx.db.prepare("UPDATE guest_orders SET status = 'cancelled'").run();
  const replay = await send();
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, 'ORDER_KEY_SPENT');
}));
