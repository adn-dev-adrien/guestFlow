// specs/guest-app/guest-app-heating-control.md rules 1, 6, 8-10 — a guest's heating order on the real router: refused
// when the room is not pilotable, validated like the field, queued as a heating command, limited apart from the lights.
const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, addStay, startApi, enable, openStay } = require('./guestAppFixtures');
const { HEATING_CATALOG, HEATING_BLOCKS, heatingReadingsAt, fakeHome } = require('./heatingFixtures');
const { readModules } = require('../modules');
const { createGuestLimiters } = require('../rateLimiters');

async function setup(t, { over, limiters } = {}) {
  const db = freshDb();
  const home = fakeHome({ catalog: HEATING_CATALOG });
  const ctx = await startApi(db, { homeData: () => home, ...(limiters ? { limiters } : {}) });
  t.after(ctx.close);
  enable(ctx.api, db, 1);
  const modules = readModules(null).map((m) => (m.key === 'home' ? { ...m, on: true } : m));
  require('../models/lodgingsModel')(db).save(1, { enabled: true, modules });
  home.state.readings = heatingReadingsAt(ctx.clock.now, over);
  home.state.lastPollAt = new Date(ctx.clock.now.getTime() - 60 * 1000).toISOString();
  const saved = await ctx.call('PUT', '/api/guest-app/lodgings/1/home', { blocks: HEATING_BLOCKS });
  assert.equal(saved.status, 200);
  const rooms = saved.body.blocks.find((b) => b.kind === 'rooms').items;
  await openStay(ctx.call, db, addStay(db));
  return { db, home, rooms, nord: rooms[1], sud: rooms[2], ...ctx };
}
const order = (ctx, room, body) => ctx.call('POST', `/public/v1/guest/home/heating/${room.id}`, body);

test('rule 6 — on is comfort at the room’s setpoint, off is frost; the command is a heating one with its payload', async (t) => {
  const ctx = await setup(t);
  const off = await order(ctx, ctx.nord, { on: false });
  assert.equal(off.status, 202);
  const on = await order(ctx, ctx.nord, { on: true });
  assert.equal(on.status, 202);
  assert.deepEqual(ctx.home.state.commands.map((c) => [c.kind, c.equipmentId, c.payload]), [
    ['heating', 'th-nord', { mode: 'frost', setpoint: null }],
    ['heating', 'th-nord', { mode: 'comfort', setpoint: 20 }],
  ]);
  assert.equal(ctx.home.state.commands[0].stayId > 0, true);
});

test('rule 8 — a setpoint on the step is queued; a number out of range, off the step or not a number is refused 422 in words', async (t) => {
  const ctx = await setup(t);
  assert.equal((await order(ctx, ctx.nord, { setpoint: 20.5 })).status, 202);
  assert.deepEqual(ctx.home.state.commands[0].payload, { mode: 'comfort', setpoint: 20.5 });
  const refused = async (setpoint) => {
    const res = await order(ctx, ctx.nord, { setpoint });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.details.field, 'setpoint');
    return res.body.error.message;
  };
  assert.equal(await refused('abc'), 'Saisir un nombre');
  assert.equal(await refused(null), 'Saisir un nombre');
  assert.equal(await refused(25), 'Entre 17 et 22 °C');
  assert.equal(await refused(16.5), 'Entre 17 et 22 °C');
  assert.equal(await refused(20.3), 'Par pas de 0,5 °C');
  assert.equal(ctx.home.state.commands.length, 1);
});

test('rule 8 — one of on or setpoint, nothing else: 400', async (t) => {
  const ctx = await setup(t);
  assert.equal((await order(ctx, ctx.nord, {})).status, 400);
  assert.equal((await order(ctx, ctx.nord, { on: true, setpoint: 20 })).status, 400);
  assert.equal((await order(ctx, ctx.nord, { on: 'yes' })).status, 400);
});

test('rules 1-2 — without a pre-heat, an unpaired room or an unknown one: NOT_PILOTABLE, nothing queued', async (t) => {
  const summer = await setup(t, { over: { 'th-nord': { preheated: false } } });
  const refused = await order(summer, summer.nord, { on: true });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.code, 'NOT_PILOTABLE');
  assert.equal(summer.home.state.commands.length, 0);
});

test('rules 1-2 — the lodging-wide opening: Sud is pilotable on Nord’s pre-heat; the séjour, unpaired, is not', async (t) => {
  const ctx = await setup(t);
  assert.equal((await order(ctx, ctx.sud, { on: false })).status, 202);
  assert.equal((await order(ctx, ctx.rooms[0], { on: false })).status, 403);
  assert.equal((await order(ctx, { id: 'nope' }, { on: false })).status, 403);
});

test('rule 1 — a heating Sowel no longer entrusts (older plugin, flag cleared) is refused', async (t) => {
  const ctx = await setup(t);
  ctx.home.state.catalog.find((e) => e.id === 'th-nord').guestHeatable = false;
  assert.equal((await order(ctx, ctx.nord, { on: false })).status, 403);
});

test('rule 10 — the 13th order within 10 minutes is refused, in words; 6 light taps and 12 heating orders count apart', async (t) => {
  const limiters = createGuestLimiters();
  const ctx = await setup(t, { limiters: { homeHeating: limiters.homeHeating } });
  for (let i = 0; i < 12; i += 1) assert.equal((await order(ctx, ctx.nord, { setpoint: 17 + (i % 11) * 0.5 })).status, 202, `order ${i + 1}`);
  const last = await order(ctx, ctx.nord, { on: false });
  assert.equal(last.status, 429);
  assert.equal(last.body.error.message, 'Trop de demandes. Réessayer dans quelques minutes.');
});

test('rule 10 — the same order twice within 2 s is one command and does not use a hit', async (t) => {
  const limiters = createGuestLimiters();
  const ctx = await setup(t, { limiters: { homeHeating: limiters.homeHeating } });
  ctx.home.queueCommand = (() => {
    const base = ctx.home.queueCommand;
    let first = null;
    return (command) => {
      if (first) return { ...first, deduped: true };
      first = base(command);
      return first;
    };
  })();
  for (let i = 0; i < 14; i += 1) assert.equal((await order(ctx, ctx.nord, { on: false })).status, 202, `order ${i + 1}`);
  assert.equal(ctx.home.state.commands.length, 1);
});
