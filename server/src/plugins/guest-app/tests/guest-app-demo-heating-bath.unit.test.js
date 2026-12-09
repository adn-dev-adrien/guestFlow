// specs/guest-app/guest-app-demo-mode.md rules 21-32 (amendment 2026-12-08) — the heating and « Mon bain » in the demo: the rooms with a heating are pilotable in a demo stay, with a state of their own;
// the demo sheet also offers the « Mon bain » spaces, whose fictitious session is built by the server around the current instant; orders and « Prolonger » are judged like real ones and written nowhere.
// Through the real routes on in-memory databases; a demo never reaches the house, the gate, a booking, a payment link nor the staff.
const test = require('node:test');
const { mock } = test;
const assert = require('node:assert/strict');
const {
  freshDb, livePlugins, paris, startApi,
} = require('./guestAppFixtures');
const { DAY, RESOURCE_ID, startBath } = require('./bathSessionFixtures');
const { fakeHome } = require('./homeFixtures');
const {
  HEATING_CATALOG, HEATING_BLOCKS, heatingReadingsAt,
} = require('./heatingFixtures');
const registry = require('../../sdk/registry');
const gate = require('../gate');
const { demoVisit, demoVisitSession } = require('../demoStay');
const { createDemoCommands } = require('../demoCommands');
const { createGuestLimiters } = require('../rateLimiters');
const { MIGRATIONS } = require('../migrations');
const { readModules } = require('../modules');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');

const API = '/public/v1/guest';

// ---------------------------------------------------------------------------------------------------------------------------------
// 3.E — the heating in the demo (rules 21-23)

async function openHeatingDemo(t, { over, limiters } = {}) {
  const db = freshDb();
  const home = fakeHome({ catalog: HEATING_CATALOG });
  const ctx = await startApi(db, { homeData: () => home, ...(limiters ? { limiters } : {}) });
  t.after(ctx.close);
  createLodgingsModel(db).save(1, { enabled: true, modules: readModules(null).map((m) => (m.key === 'home' ? { ...m, on: true } : m)) });
  home.state.readings = heatingReadingsAt(ctx.clock.now, over);
  home.state.lastPollAt = new Date(ctx.clock.now.getTime() - 60 * 1000).toISOString();
  const saved = await ctx.call('PUT', '/api/guest-app/lodgings/1/home', { blocks: HEATING_BLOCKS });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const rooms = saved.body.blocks.find((b) => b.kind === 'rooms').items;
  const link = createDemoLinkModel(db).ensure(ctx.clock.now);
  const opened = await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const switchTo = (moment) => ctx.call('POST', `${API}/sessions/demo/switch`, { propertyId: 1, moment });
  const page = async () => (await ctx.call('GET', `${API}/home`)).body.data;
  const room = async (id) => (await page()).blocks.find((b) => b.kind === 'rooms').items.find((r) => r.id === id);
  return {
    db, home, rooms, switchTo, page, room, nord: rooms[1], sud: rooms[2], ...ctx,
  };
}

const order = (ctx, room, body) => ctx.call('POST', `${API}/home/heating/${room.id}`, body);
const later = (ctx, ms = 3000) => { ctx.clock.now = new Date(ctx.clock.now.getTime() + ms); };

test('rule 21: in a demo stay the rooms with a heating are pilotable, first in « Pièces », whatever the house’s pre-heat', async (t) => {
  const ctx = await openHeatingDemo(t, { over: { 'th-nord': { preheated: false }, 'th-sud': { preheated: false } } });
  const items = (await ctx.page()).blocks.find((b) => b.kind === 'rooms').items;
  assert.deepEqual(items.map((r) => [r.label, Boolean(r.heating)]), [['Chambre Marron', true], ['Chambre Rose', true], ['Séjour', false]]);
  assert.equal(items[0].heating.pilotable, true);
});

test('rule 21: before the arrival and after the departure the rooms follow the real rule — plain tiles, no pilotable heating', async (t) => {
  const ctx = await openHeatingDemo(t);
  for (const moment of ['preArrival', 'ended']) {
    assert.equal((await ctx.switchTo(moment)).status, 200);
    const read = await ctx.call('GET', `${API}/home`);
    const rooms = read.status === 200 ? read.body.data.blocks.find((b) => b.kind === 'rooms').items : [];
    assert.equal(rooms.filter((r) => r.heating).length, 0, moment);
    assert.equal((await order(ctx, ctx.nord, { on: false })).status === 202, false, `${moment}: no order is accepted`);
  }
});

test('rule 22: the readings are the house’s, the switch starts on at 20 °C, and the house’s pill or an open window lock nothing', async (t) => {
  const ctx = await openHeatingDemo(t, { over: { 'th-nord': { ownerMode: 'pause', cut: 'window', target: 18 } } });
  const nord = await ctx.room(ctx.nord.id);
  assert.deepEqual([nord.temperature, nord.humidity], ['18,4', '54 %'], 'the temperature and humidity are the house’s');
  assert.deepEqual([nord.heating.on, nord.heating.setpoint, nord.heating.state, nord.heating.stateLabel, nord.heating.editable], [true, '20,0', 'heat', 'Chauffe', true]);
  assert.equal((await order(ctx, ctx.nord, { setpoint: 21 })).status, 202, 'not « Réglé par l’hôte », not « Fenêtre ouverte »');
});

test('rule 22: the chip reads the real temperature against the demo setpoint — Hors gel off, À température at or above it, Chauffe below', async (t) => {
  const ctx = await openHeatingDemo(t);
  const apply = async (body) => {
    const queued = await order(ctx, ctx.nord, body);
    assert.equal(queued.status, 202, JSON.stringify(queued.body));
    later(ctx, 1100);
    return (await ctx.room(ctx.nord.id)).heating;
  };
  assert.equal((await apply({ setpoint: 17 })).stateLabel, 'À température', '18,4 °C ≥ 17 °C');
  assert.equal((await apply({ setpoint: 21.5 })).stateLabel, 'Chauffe', '18,4 °C < 21,5 °C');
  const off = await apply({ on: false });
  assert.deepEqual([off.on, off.stateLabel], [false, 'Hors gel']);
  const on = await apply({ on: true });
  assert.deepEqual([on.on, on.setpoint], [true, '21,5'], 'switching back on returns to the setpoint the room had');
});

test('rule 22: the state is this session’s own — another demo session starts again at 20 °C', async (t) => {
  const ctx = await openHeatingDemo(t);
  await order(ctx, ctx.nord, { setpoint: 22 });
  later(ctx, 1100);
  assert.equal((await ctx.room(ctx.nord.id)).heating.setpoint, '22,0');
  const link = createDemoLinkModel(ctx.db).ensure(ctx.clock.now);
  const other = await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token }, { cookie: null });
  assert.equal(other.status, 200);
  assert.equal((await ctx.room(ctx.nord.id)).heating.setpoint, '20,0');
});

test('rule 23: the refusals are the real ones — 400 and the three 422 in words — and nothing is simulated for them', async (t) => {
  const ctx = await openHeatingDemo(t);
  assert.equal((await order(ctx, ctx.nord, {})).status, 400);
  assert.equal((await order(ctx, ctx.nord, { on: true, setpoint: 20 })).status, 400);
  assert.equal((await order(ctx, ctx.nord, { on: 'yes' })).status, 400);
  const refused = async (setpoint) => {
    const res = await order(ctx, ctx.nord, { setpoint });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.details.field, 'setpoint');
    return res.body.error.message;
  };
  assert.equal(await refused('abc'), 'Saisir un nombre');
  assert.equal(await refused(25), 'Entre 17 et 22 °C');
  assert.equal(await refused(20.3), 'Par pas de 0,5 °C');
  assert.equal((await order(ctx, { id: 'nope' }, { on: false })).status, 403, 'an unknown room is not pilotable');
  assert.equal((await order(ctx, ctx.rooms[0], { on: false })).status, 403, 'the room without a heating is not pilotable');
  assert.equal((await ctx.room(ctx.nord.id)).heating.setpoint, '20,0');
});

test('rule 23: a valid order is accepted, done after about a second, shown on the next page — and never reaches the house', async (t) => {
  const ctx = await openHeatingDemo(t);
  const queued = await order(ctx, ctx.nord, { setpoint: 21.5 });
  assert.equal(queued.status, 202);
  assert.match(queued.body.data.id, /^demo-\d+$/);
  assert.equal(queued.body.data.state, 'pending');
  assert.equal((await ctx.room(ctx.nord.id)).heating.setpoint, '20,0', 'still the old one while pending');
  assert.equal((await ctx.call('GET', `${API}/home/commands/${queued.body.data.id}`)).body.data.state, 'pending');
  later(ctx, 1100);
  assert.equal((await ctx.call('GET', `${API}/home/commands/${queued.body.data.id}`)).body.data.state, 'done');
  assert.equal((await ctx.room(ctx.nord.id)).heating.setpoint, '21,5');
  assert.deepEqual(ctx.home.state.commands, [], 'queueCommand was never called');
  assert.equal((await ctx.call('GET', `${API}/home/commands/demo-999`)).status, 404);
});

test('rule 23: the 13th order within 10 minutes is refused 429, keyed on the demo session', async (t) => {
  const limiters = createGuestLimiters();
  const ctx = await openHeatingDemo(t, { limiters: { homeHeating: limiters.homeHeating } });
  for (let i = 0; i < 12; i += 1) {
    later(ctx);
    assert.equal((await order(ctx, ctx.nord, { setpoint: 17 + (i % 11) * 0.5 })).status, 202, `order ${i + 1}`);
  }
  later(ctx);
  const last = await order(ctx, ctx.nord, { on: false });
  assert.equal(last.status, 429);
  assert.equal(last.body.error.message, 'Trop de demandes. Réessayer dans quelques minutes.');
  assert.deepEqual(ctx.home.state.commands, []);
});

test('rule 23: the simulated heating commands settle per session and keep the setpoint through a frost order', () => {
  const clock = { now: new Date() };
  const store = createDemoCommands({ now: () => clock.now, settleMs: 1000 });
  store.queue(1, {
    equipmentId: 'th-nord', value: 'on', kind: 'heating', payload: { mode: 'comfort', setpoint: 21.5 },
  });
  assert.deepEqual(store.settledHeating(1), [], 'pending: nothing settled');
  clock.now = new Date(clock.now.getTime() + 1000);
  store.queue(1, {
    equipmentId: 'th-nord', value: 'off', kind: 'heating', payload: { mode: 'frost', setpoint: null },
  });
  clock.now = new Date(clock.now.getTime() + 1000);
  assert.deepEqual(store.settledHeating(1), [{ equipmentId: 'th-nord', mode: 'frost', setpoint: 21.5 }]);
  assert.deepEqual(store.settled(1), [], 'a heating order is no light');
  assert.deepEqual(store.settledHeating(2), []);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 3.F — « Mon bain » in the demo: the fictitious session (rule 25)

const MODE_OF = { preArrival: 'before', stay: 'session', ended: 'ended' };
const SPACE = { resourceId: RESOURCE_ID, name: 'Bain nordique' };
const minutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

const INSTANTS = [
  ['10:00 on an ordinary day', new Date('2026-12-08T09:00:00Z')], // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  ['21:45', new Date('2026-12-08T20:45:00Z')], // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  ['23:30', new Date('2026-12-08T22:30:00Z')], // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  ['00:50 on the spring-forward night', new Date('2026-03-28T23:50:00Z')], // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  ['03:30 after the fall-back night', new Date('2026-10-25T02:30:00Z')], // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  ['01:10 the day the clocks go back', new Date('2026-10-24T23:10:00Z')], // date-literal-ok: a fixed instant handed to a pure function, never compared with today
];

for (const [label, now] of INSTANTS) {
  test(`rule 25: demoVisit at ${label} — each moment derives its mode through the real helpers, on the half-hour grid, never across midnight`, () => {
    for (const [moment, mode] of Object.entries(MODE_OF)) {
      const built = demoVisitSession({ space: SPACE, moment, now });
      assert.ok(built, `${moment}: the hours are readable`);
      assert.equal(built.mode, mode, `${moment}: derived mode`);
      const { booking, window } = built;
      assert.deepEqual([booking.bookingId, booking.demo, booking.firstName, booking.people, booking.resourceName], [null, true, 'Camille', 2, 'Bain nordique']);
      assert.ok(minutes(booking.end) > minutes(booking.start), 'the end follows the start on the same date');
      assert.ok(minutes(booking.start) % 30 === 0 && minutes(booking.end) % 30 === 0, 'on the half-hour grid');
      if (moment === 'stay') {
        assert.ok(window.sessionStart <= now && now < window.sessionEnd, 'under way');
        assert.ok(booking.arrivedAt, '« En cours »');
      }
      if (moment === 'preArrival') {
        assert.ok(window.start > now && window.start.getTime() - now.getTime() <= 90 * 60 * 1000, 'the window opens within the hour and a half');
        assert.equal(booking.arrivedAt, null);
      }
      if (moment === 'ended') assert.ok(window.end <= now, 'its window is closed');
    }
  });
}

test('rule 25: the session lasts two hours and « Prolonger » hours lengthen it; one that would cross midnight ends at 24:00 instead', () => {
  const noon = new Date('2026-12-08T11:10:00Z'); // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  const two = demoVisit(SPACE, 'stay', noon);
  assert.deepEqual([two.date, two.start, two.end], ['2026-12-08', '12:00', '14:00']); // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  assert.equal(demoVisit(SPACE, 'stay', noon, 1).end, '15:00');
  const late = demoVisit(SPACE, 'stay', new Date('2026-12-08T22:40:00Z')); // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  assert.deepEqual([late.date, late.start, late.end], ['2026-12-08', '22:00', '24:00'], 'started earlier, ending at midnight'); // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  const soon = demoVisit(SPACE, 'preArrival', new Date('2026-12-08T17:10:00Z')); // date-literal-ok: a fixed instant handed to a pure function, never compared with today
  assert.deepEqual([soon.start, soon.end], ['22:30', '24:00'], 'shorter, never across midnight');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// 3.F — the demo session on the routes

async function openBathDemo(options = {}) {
  const ctx = await startBath(options);
  const gateReads = [];
  createLodgingsModel(ctx.db).save(1, { enabled: true });
  const link = createDemoLinkModel(ctx.db).ensure(ctx.clock.now);
  const opened = await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const toSpace = (moment = 'stay', resourceId = RESOURCE_ID) => ctx.call('POST', `${API}/sessions/demo/switch`, { resourceId, moment });
  const toLodging = (moment = 'stay') => ctx.call('POST', `${API}/sessions/demo/switch`, { propertyId: 1, moment });
  return {
    ...ctx, link, opened, gateReads, toSpace, toLodging,
  };
}

async function withBathDemo(name, fn, options) {
  test(name, async () => {
    const ctx = await openBathDemo(options);
    try {
      await fn(ctx);
    } finally {
      await ctx.close();
      registry.reset();
    }
  });
}

const WRITES = ['reservations', 'clients', 'reservation_options', 'reservation_resources', 'reservation_custom_options', 'reservation_nights', 'reservation_history',
  'guest_orders', 'guest_app_stock_counts', 'payment_links', 'resource_bookings', 'terms_acceptances'];
const present = (db, table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
const counts = (db) => Object.fromEntries(WRITES.filter((table) => present(db, table)).map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]));
const untouched = (ctx) => {
  assert.deepEqual([ctx.state.added.length, ctx.state.extended.length, ctx.minted.length, ctx.pushes.length], [0, 0, 0, 0], 'no booking line, no extension, no payment link, no staff push');
};
const timesOf = (body) => body.data.days.flatMap((day) => day.times.map((t) => t.at));
const plain = (text) => String(text).replace(/\s/g, ' ');

withBathDemo('rules 24, 27: the demo block offers the lodgings, then the « Mon bain » spaces, and says which one the session shows', async ({ call, toSpace, toLodging }) => {
  const first = (await call('GET', `${API}/me`)).body.data;
  assert.deepEqual(first.demo.bathSpaces, [{ resourceId: RESOURCE_ID, name: 'Bain nordique' }]);
  assert.deepEqual(first.demo.target.kind, 'lodging');
  const bath = await toSpace('stay');
  assert.equal(bath.status, 200, JSON.stringify(bath.body));
  assert.deepEqual([bath.body.data.kind, bath.body.data.mode, bath.body.data.demo.moment, bath.body.data.demo.target], ['session', 'session', 'stay', { kind: 'session', id: RESOURCE_ID }]);
  assert.equal(bath.body.data.lodging.name, 'Bain nordique');
  assert.equal(bath.body.data.guest.firstName, 'Camille');
  assert.deepEqual(bath.body.data.demo.lodgings.map((l) => l.propertyId), [1]);
  const back = await toLodging('stay');
  assert.equal(back.status, 200);
  assert.deepEqual([back.body.data.kind, back.body.data.demo.target], [undefined, { kind: 'lodging', id: 1 }]);
});

withBathDemo('rules 26, 27: the session row carries the resource or the lodging, exactly one; both targets or neither are a 400', async ({ call, db, toSpace, toLodging }) => {
  const row = () => db.prepare("SELECT propertyId, demoResourceId, demoMoment, mode FROM guest_sessions WHERE origin = 'demo'").get();
  await toSpace('preArrival');
  assert.deepEqual(row(), { propertyId: null, demoResourceId: RESOURCE_ID, demoMoment: 'preArrival', mode: 'before' });
  await toLodging('stay');
  assert.deepEqual(row(), { propertyId: 1, demoResourceId: null, demoMoment: 'stay', mode: 'stay' });
  for (const body of [{ propertyId: 1, resourceId: RESOURCE_ID, moment: 'stay' }, { moment: 'stay' }, { resourceId: 99, moment: 'stay' }, { resourceId: '5', moment: 'stay' }, { resourceId: RESOURCE_ID, moment: 'later' }]) {
    const refused = await call('POST', `${API}/sessions/demo/switch`, body);
    assert.deepEqual([refused.status, refused.body.error.code], [400, 'INVALID_INPUT'], JSON.stringify(body));
  }
  assert.deepEqual(row(), { propertyId: 1, demoResourceId: null, demoMoment: 'stay', mode: 'stay' }, 'a refusal changes nothing');
});

withBathDemo('rule 26: a space switched off while shown falls back to the first enabled lodging', async ({ call, spaces, toSpace }) => {
  await toSpace('stay');
  spaces.save(RESOURCE_ID, { enabled: false }, new Date());
  const me = (await call('GET', `${API}/me`)).body.data;
  assert.equal(me.lodging.name, 'La Granja');
  assert.deepEqual([me.kind, me.demo.target], [undefined, { kind: 'lodging', id: 1 }]);
});

withBathDemo('rule 26: without the bookings plugin the demo lists no bath space and one shown falls back to the first lodging — never a 500', async ({ call, state, toSpace }) => {
  await toSpace('stay');
  state.offerOff = true;
  const me = await call('GET', `${API}/me`);
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.data.lodging.name, 'La Granja');
  assert.deepEqual([me.body.data.demo.target, me.body.data.demo.bathSpaces], [{ kind: 'lodging', id: 1 }, []]);
  assert.equal((await toSpace('stay')).status, 400, 'a bath space the demo does not list cannot be switched to');
});

withBathDemo('rule 28: « Ma séance » reads what a real session reads at that moment — upcoming with its countdown, under way, then the thank-you', async ({ call, toSpace, spaces }) => {
  spaces.save(RESOURCE_ID, { giftUrl: 'https://solio.example.test/bons', bookUrl: 'https://solio.example.test/bain' }, new Date());
  const before = (await toSpace('preArrival')).body.data;
  assert.deepEqual([before.mode, before.session.state, before.session.resourceName, before.session.people], ['before', 'upcoming', 'Bain nordique', 2]);
  assert.ok(before.session.countdown.seconds > 0 && before.opensAt);
  assert.equal(before.session.extend.offered, true);
  const during = (await toSpace('stay')).body.data;
  assert.deepEqual([during.mode, during.session.state, during.session.stateLabel], ['session', 'running', 'En cours']);
  assert.equal(during.session.timeLabel, '15 h–17 h', 'around the clock’s 15:00');
  assert.equal(during.ended, undefined);
  const after = (await toSpace('ended')).body.data;
  assert.deepEqual([after.mode, after.session.state], ['ended', 'over']);
  assert.match(after.ended.thanks, /^Merci pour votre passage/);
  assert.deepEqual(after.ended.actions.map((a) => a.key), ['gift', 'book']);
  for (const path of ['shop', 'orders']) {
    const closed = await call('GET', `${API}/${path}`);
    assert.deepEqual([closed.status, closed.body.error.code], [404, 'MODULE_OFF'], `${path}: once the window has closed, a demo shows what a real session shows`);
  }
});

withBathDemo('rule 28: the shop, the delivery times and the booklet are the real ones, on the fictitious hours', async ({ call, toSpace }) => {
  await toSpace('stay');
  const shop = await call('GET', `${API}/shop`);
  assert.deepEqual(shop.body.data.categories[0].items.map((i) => [i.id, i.price]), [[10, 6], [11, 14]]);
  const slots = await call('POST', `${API}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] });
  assert.equal(slots.body.data.needed, true);
  const first = timesOf(slots.body)[0];
  assert.ok(Date.parse(first) > paris(DAY, '15:00').getTime(), 'after the lead, inside the session');
  const quote = await call('POST', `${API}/orders/quote`, { lines: [{ kind: 'option', id: 10, quantity: 2 }], deliverAt: first });
  assert.equal(quote.body.data.total, 12);
  assert.equal(Date.parse(quote.body.data.deliverAt), Date.parse(first));
});

withBathDemo('rule 29: an order is judged like a real one and answered « Démo », whatever the payment — nothing is written, minted or pushed', async (ctx) => {
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  try {
    const { call, db, toSpace } = ctx;
    await toSpace('stay');
    const slots = await call('POST', `${API}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] });
    const deliverAt = timesOf(slots.body)[0];
    const before = counts(db);
    const note = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 2 }, { kind: 'option', id: 11, quantity: 1 }], deliverAt, payment: 'note' });
    assert.deepEqual([note.status, note.body.data.status, note.body.data.demo], [200, 'confirmed', true], JSON.stringify(note.body));
    const card = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'card' });
    assert.deepEqual([card.status, card.body.data.status, card.body.data.paymentUrl], [200, 'confirmed', undefined], 'a card order ends on the confirmation, no link');
    assert.deepEqual(counts(db), before, 'no guest_orders row, no resource booking, no document line, no payment link');
    untouched(ctx);
    const listed = (await call('GET', `${API}/orders`)).body.data.orders;
    assert.deepEqual(listed.map((o) => [o.id, o.demo, o.total, o.status]), [[2, true, 14, 'confirmed'], [1, true, 26, 'confirmed']], 'newest first, from the session’s memory');
    assert.equal(listed[1].statusLabel, 'À régler sur place');
    assert.equal((await call('GET', `${API}/orders/${listed[1].id}`)).body.data.demo, true);
    const gone = await call('POST', `${API}/orders/${listed[0].id}/abandon`);
    assert.equal(gone.body.data.status, 'abandoned');
    assert.equal((await call('GET', `${API}/orders`)).body.data.orders.length, 1);
    assert.equal((await call('GET', `${API}/orders/77`)).status, 404);
    assert.deepEqual(counts(db), before);
  } finally {
    restore();
  }
});

withBathDemo('rule 29: the real refusals come first — outside the session, no time, a missing payment choice, a card without a provider', async (ctx) => {
  const { call, db, toSpace } = ctx;
  await toSpace('stay');
  const before = counts(db);
  const outside = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 1 }], deliverAt: paris(DAY, '20:30').toISOString(), payment: 'note' });
  assert.deepEqual([outside.status, outside.body.error.code], [409, 'DELIVERY_OUTSIDE_SESSION']);
  const noTime = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 1 }], payment: 'note' });
  assert.deepEqual([noTime.status, noTime.body.error.code], [400, 'INVALID_INPUT']);
  const noChoice = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'none' });
  assert.deepEqual([noChoice.status, noChoice.body.error.code], [400, 'INVALID_INPUT']);
  const card = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'card' });
  assert.deepEqual([card.status, card.body.error.code], [409, 'CARD_UNAVAILABLE']);
  assert.deepEqual((await call('GET', `${API}/orders`)).body.data.orders, [], 'a refused order is not remembered');
  assert.deepEqual(counts(db), before);
  untouched(ctx);
});

withBathDemo('rule 29: the order ceiling is the real one', async ({ call, toSpace }) => {
  await toSpace('stay');
  const big = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 11, quantity: 4 }], payment: 'note' });
  assert.deepEqual([big.status, big.body.error.code], [400, 'ORDER_LIMIT']);
}, { api: { maxOrderTotal: () => 40 } });

withBathDemo('rule 29: a replayed Idempotency-Key answers the simulated order it made, once', async (ctx) => {
  await ctx.toSpace('stay');
  const keyed = async () => {
    const res = await fetch(`${ctx.base}${API}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: ctx.cookies.value, 'Idempotency-Key': 'demo-key-0001' },
      body: JSON.stringify({ lines: [{ kind: 'option', id: 11, quantity: 1 }], payment: 'note' }),
    });
    return { status: res.status, body: await res.json() };
  };
  const first = await keyed();
  const again = await keyed();
  assert.deepEqual([first.status, again.status, again.body.data.orderId], [200, 200, first.body.data.orderId]);
  assert.equal((await ctx.call('GET', `${API}/orders`)).body.data.orders.length, 1);
});

const sentQuotes = (ctx) => ctx.state.extendQuotes || [];

withBathDemo('rule 30: « Prolonger » is offered on the real quote given the fictitious session — no booking id — and its refusals are the real ones', async (ctx) => {
  const { call, toSpace } = ctx;
  const card = (await toSpace('stay')).body.data.session.extend;
  assert.deepEqual([card.offered, card.endTime, plain(card.priceLabel)], [true, '18:00', '45 €']);
  const asked = sentQuotes(ctx).at(-1);
  assert.equal(asked.bookingId, undefined, 'no booking id');
  assert.deepEqual([asked.session.bookingId, asked.session.resourceId, asked.session.date, asked.session.start, asked.session.end], [null, RESOURCE_ID, DAY, '15:00', '17:00']);
  for (const [code, status] of [['NEXT_HOUR_TAKEN', 409], ['CLOSED', 409], ['TOO_LATE', 409]]) {
    ctx.state.extend = { ok: false, code, message: 'x' };
    const refused = await call('POST', `${API}/session/extend`, { payment: 'note' });
    assert.deepEqual([refused.status, refused.body.error.code], [status, code]);
  }
  assert.equal((await call('GET', `${API}/orders`)).body.data.orders.length, 0);
});

withBathDemo('rule 30: confirmed, it writes nothing; the demo session remembers its new end, the delivery times widen and the next hour can be asked again', async (ctx) => {
  const { call, toSpace } = ctx;
  await toSpace('stay');
  const timesBefore = timesOf((await call('POST', `${API}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] })).body);
  const before = counts(ctx.db);
  const done = await call('POST', `${API}/session/extend`, { payment: 'note' });
  assert.deepEqual([done.status, done.body.data.status, done.body.data.demo], [200, 'confirmed', true], JSON.stringify(done.body));
  assert.deepEqual(counts(ctx.db), before);
  untouched(ctx);
  const card = (await call('GET', `${API}/me/session`)).body.data;
  assert.equal(card.timeLabel, '15 h–18 h', 'the card reads « jusqu’à 18 h »');
  assert.equal(card.extend.until, 'jusqu’à 19 h', 'the real quote is asked again from the new end');
  assert.deepEqual(sentQuotes(ctx).at(-1).session.end, '18:00');
  const timesAfter = timesOf((await call('POST', `${API}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] })).body);
  assert.ok(timesAfter.length > timesBefore.length, 'the delivery times widen');
  assert.equal((await call('POST', `${API}/session/extend`, { payment: 'note' })).status, 200);
  assert.equal((await call('GET', `${API}/me/session`)).body.data.timeLabel, '15 h–19 h');
  assert.equal((await call('GET', `${API}/orders`)).body.data.orders.length, 2, 'the extensions are simulated orders of the session');
});

withBathDemo('rule 30: the extension is remembered for the choice it was made on only', async ({ call, toSpace, toLodging }) => {
  await toSpace('stay');
  await call('POST', `${API}/session/extend`, { payment: 'note' });
  await toLodging('stay');
  assert.equal((await toSpace('preArrival')).body.data.session.timeLabel, '19 h–21 h', 'another moment starts from two hours again');
  assert.equal((await toSpace('stay')).body.data.session.timeLabel, '15 h–18 h', 'the same choice finds its extension again');
});

withBathDemo('rule 30: a card extension needs a provider, like a real one', async (ctx) => {
  const { call, toSpace } = ctx;
  await toSpace('stay');
  const refused = await call('POST', `${API}/session/extend`, { payment: 'card' });
  assert.deepEqual([refused.status, refused.body.error.code], [409, 'CARD_UNAVAILABLE']);
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  try {
    const done = await call('POST', `${API}/session/extend`, { payment: 'card' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data.paymentUrl, undefined);
    untouched(ctx);
  } finally {
    restore();
  }
});

withBathDemo('rule 31: in « Pendant la séance » the gate tile is the fictitious keypad; « Avant la séance » has none; no key is read or listed', async (ctx) => {
  const { call, toSpace } = ctx;
  livePlugins({ hourly: false });
  registry.ensure('gate-access');
  const keyUrlOf = mock.method(gate, 'keyUrlOf', () => 'https://portail.example.test/real-key');
  const keyStartOf = mock.method(gate, 'keyStartOf', () => '2099-07-07T12:00:00Z');
  try {
    const during = (await toSpace('stay')).body.data;
    const tile = during.tiles.find((t) => t.key === 'gate');
    assert.deepEqual([tile.state, tile.code, tile.url], ['demo', '1234', undefined]);
    assert.deepEqual((await call('GET', `${API}/gate`)).body.data, { state: 'demo', code: '1234' });
    const early = (await toSpace('preArrival')).body.data;
    assert.equal(early.tiles.find((t) => t.key === 'gate'), undefined, 'as a real session before its window');
    assert.deepEqual((await call('GET', `${API}/gate`)).body.data, { state: 'outside' }, 'no key, no keypad');
    assert.equal(keyUrlOf.mock.callCount(), 0);
    assert.equal(keyStartOf.mock.callCount(), 0);
    const listed = ctx.api.gateSessions({ from: DAY, to: DAY });
    assert.deepEqual(listed.map((b) => b.bookingId), [7], 'only the real booking is listed for Sowel: a demo session has no key');
  } finally {
    keyUrlOf.mock.restore();
    keyStartOf.mock.restore();
  }
});

withBathDemo('rule 32: every write route of « Mon bain » is accounted for and, as a demo session, leaves every table, booking line, link and push untouched', async (ctx) => {
  const { call, db, toSpace } = ctx;
  const restore = livePlugins({ hourly: false, payment: 'ready' });
  try {
    const paths = ctx.api.publicRouter.stack.filter((layer) => layer.route && layer.route.methods.post).map((layer) => layer.route.path);
    const bathWrites = ['/orders', '/orders/:id/abandon', '/session/extend'];
    assert.ok(bathWrites.every((p) => paths.includes(p)), 'the routes this suite exercises exist');
    await toSpace('stay');
    const before = counts(db);
    const slots = await call('POST', `${API}/shop/delivery-slots`, { lines: [{ kind: 'option', id: 10 }] });
    const placed = await call('POST', `${API}/orders`, { lines: [{ kind: 'option', id: 10, quantity: 1 }], deliverAt: timesOf(slots.body)[0], payment: 'card' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    assert.equal((await call('POST', `${API}/orders/quote`, { lines: [{ kind: 'option', id: 11, quantity: 1 }] })).status, 200);
    assert.equal((await call('POST', `${API}/session/extend/quote`)).status, 200);
    assert.equal((await call('POST', `${API}/session/extend`, { payment: 'card' })).status, 200);
    assert.equal((await call('POST', `${API}/orders/${placed.body.data.orderId}/abandon`)).status, 200);
    assert.deepEqual(counts(db), before);
    untouched(ctx);
    // A card callback names an order of the table: a demo order was never one, so nothing is honoured.
    const paid = ctx.api.orderPaid({ reservationId: null, ref: String(placed.body.data.orderId), linkId: 1, amountCents: 600, paidDate: DAY, paidAt: `${DAY}T13:00:00Z`, providerPaymentId: 'p' });
    assert.notEqual(paid && paid.effect, 'guest-order-paid');
    untouched(ctx);
    assert.deepEqual(counts(db), before);
  } finally {
    restore();
  }
});

withBathDemo('a demo session on a bath space does not reach the stay’s own routes', async ({ call, toSpace }) => {
  await toSpace('stay');
  assert.equal((await call('GET', `${API}/home`)).status, 404, 'no Domotique module in a bath space');
  assert.equal((await call('POST', `${API}/home/heating/x`, { on: true })).status, 404);
  assert.equal((await call('GET', `${API}/arrival-time`)).status, 403);
});

withBathDemo('rule 3, rule 1: reopening the demo link on a phone showing a bath space answers the bath’s own shape', async ({ call, link, toSpace }) => {
  await toSpace('preArrival');
  const again = await call('POST', `${API}/sessions/demo`, { demoToken: link.token });
  assert.deepEqual([again.body.data.kind, again.body.data.mode, again.body.data.lodging.name], ['session', 'before', 'Bain nordique']);
  assert.ok(again.body.data.opensAt);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// §5 — the migration

test('§5: guest_demo_bath_v11 adds demoResourceId, keeps every session row and runs twice without harm', () => {
  const Database = require('better-sqlite3');
  const old = new Database(':memory:');
  MIGRATIONS.filter((m) => m.name !== 'guest_demo_bath_v11' && m.name !== 'establishment_shared_facts_v1').forEach((m) => m.up(old));
  assert.equal(old.prepare('PRAGMA table_info(guest_sessions)').all().some((c) => c.name === 'demoResourceId'), false);
  old.prepare(`INSERT INTO guest_sessions (tokenHash, propertyId, reservationId, mode, origin, stayLinkId, createdAt, lastSeenAt, expiresAt)
    VALUES ('h1', 1, 7, 'stay', 'link', 3, 'c', 'l', 'e')`).run();
  const migration = MIGRATIONS.find((m) => m.name === 'guest_demo_bath_v11');
  migration.up(old);
  migration.up(old);
  const kept = old.prepare('SELECT tokenHash, reservationId, origin, demoResourceId FROM guest_sessions').all();
  assert.deepEqual(kept, [{ tokenHash: 'h1', reservationId: 7, origin: 'link', demoResourceId: null }]);
  old.prepare(`INSERT INTO guest_sessions (tokenHash, propertyId, mode, origin, demoLinkId, demoMoment, demoResourceId, createdAt, lastSeenAt, expiresAt)
    VALUES ('h2', NULL, 'session', 'demo', 1, 'stay', 5, 'c', 'l', 'e')`).run();
  assert.equal(old.prepare('SELECT demoResourceId FROM guest_sessions WHERE tokenHash = ?').get('h2').demoResourceId, 5);
});
