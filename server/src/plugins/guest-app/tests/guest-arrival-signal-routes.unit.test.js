// specs/guest-app/guest-app-arrival-signal.md rules 6-10 — the signal through the real routes: stored once, answered again without a second push, refused outside its window, simulated in a demo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const bathFx = require('./bathSessionFixtures');
const { startApi, enable } = require('./guestAppFixtures');
const { createGuestLimiters } = require('../rateLimiters');
const createDemoLinkModel = require('../models/demoLinkModel');
const createLodgingsModel = require('../models/lodgingsModel');

const {
  db, openArrival, wallClockToDate, addDaysToIsoDate, todayIso, flush, fakeProvider, livePlugins,
} = fx;
const API = '/public/v1/guest';
const signals = (database = db) => database.prepare('SELECT * FROM guest_arrival_signals').all();
const forget = () => db.prepare('DELETE FROM guest_arrival_signals').run();
const at = (time, day = todayIso()) => wallClockToDate(day, time);
const post = (ctx) => ctx.call('POST', `${API}/arrival-signal`, {});
const open = (time, options = {}) => openArrival({ daysAhead: 0, now: at(time), ...options });
const arrivals = (ctx) => ctx.pushes.filter((p) => p.key === 'guest-arrived');

test('rules 6-7 — a stay’s signal is stored once with the instant, answered in the guest’s words, and a second call answers the first instant', async () => {
  forget();
  const ctx = await open('14:42');
  try {
    const first = await post(ctx);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.sentLabel, '14 h 42');
    assert.equal(signals().length, 1);
    assert.equal(signals()[0].reservationId, ctx.stayId);
    assert.equal(signals()[0].signalledAt, at('14:42').toISOString());
    ctx.clock.now = at('14:50');
    const again = await post(ctx);
    assert.deepEqual([again.status, again.body.data.sentAt], [200, first.body.data.sentAt], 'the first instant is kept');
    assert.equal(signals().length, 1);
    await flush();
    assert.equal(arrivals(ctx).length, 1, 'and nothing is pushed twice');
    const me = await ctx.call('GET', `${API}/me`);
    assert.deepEqual(
      [me.body.data.arrivalSignal.state, me.body.data.arrivalSignal.label, me.body.data.arrivalSignal.sentLabel],
      ['sent', 'L’équipe est prévenue · 14 h 42', '14 h 42'],
    );
  } finally { await ctx.close(); }
});

test('rule 6 — the sent line is in English for an English-speaking guest, « 2:42 pm »', async () => {
  forget();
  const ctx = await open('14:42');
  try {
    const language = (value) => db.prepare('UPDATE clients SET emailLanguage = ? WHERE id = (SELECT clientId FROM reservations WHERE id = ?)').run(value, ctx.stayId);
    language('en');
    const sent = await post(ctx);
    assert.equal(sent.body.data.sentLabel, '2:42 pm');
    const me = await ctx.call('GET', `${API}/me`);
    assert.deepEqual([me.body.data.arrivalSignal.label], ['The team has been told · 2:42 pm']);
    language('fr');
  } finally { await ctx.close(); }
});

test('rule 7 — two taps at once store one row and answer the same instant', async () => {
  forget();
  const ctx = await open('15:00');
  try {
    const [a, b] = await Promise.all([post(ctx), post(ctx)]);
    assert.deepEqual([a.status, b.status, a.body.data.sentAt === b.body.data.sentAt], [200, 200, true]);
    assert.equal(signals().length, 1);
    await flush();
    assert.equal(arrivals(ctx).length, 1);
  } finally { await ctx.close(); }
});

test('rule 9 — before planned − 3 h and after the day: SIGNAL_CLOSED in the guest’s words; once the arrival is validated: ARRIVAL_DONE; nothing is stored', async () => {
  forget();
  const early = await open('12:59');
  try {
    const refused = await post(early);
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.message], [409, 'SIGNAL_CLOSED', 'Ce signal s’ouvre 3 h avant votre arrivée.']);
  } finally { await early.close(); }
  const late = await openArrival({ daysAhead: 0, now: at('00:00', addDaysToIsoDate(todayIso(), 1)) });
  try {
    const refused = await post(late);
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.message], [409, 'SIGNAL_CLOSED', 'Ce signal n’est plus disponible.']);
  } finally { await late.close(); }
  const done = await open('15:00');
  try {
    db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(new Date().toISOString(), done.stayId);
    const refused = await post(done);
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.message], [409, 'ARRIVAL_DONE', 'Votre arrivée est déjà enregistrée.']);
  } finally { await done.close(); }
  assert.equal(signals().length, 0);
});

test('rule 7 — a replay after the staff validated the arrival still answers the stored instant', async () => {
  forget();
  const ctx = await open('15:00');
  try {
    const first = await post(ctx);
    db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(new Date().toISOString(), ctx.stayId);
    const again = await post(ctx);
    assert.deepEqual([again.status, again.body.data.sentAt], [200, first.body.data.sentAt]);
  } finally { await ctx.close(); }
});

test('rules 6-9 — a bath session signals from its start − 3 h, once, and is refused after the arrival is marked or the session is over', async () => {
  const ctx = await bathFx.startBath({ at: [bathFx.DAY, '15:59'] });
  try {
    await ctx.open();
    const early = await post(ctx);
    assert.deepEqual([early.status, early.body.error.code], [409, 'SIGNAL_CLOSED']);
    bathFx.move(ctx, bathFx.DAY, '16:30');
    await ctx.open();
    const first = await post(ctx);
    assert.deepEqual([first.status, first.body.data.sentLabel], [200, '16 h 30'], JSON.stringify(first.body));
    assert.deepEqual(signals(ctx.db).map((s) => [s.reservationId, s.resourceBookingId]), [[null, bathFx.BOOKING_ID]]);
    bathFx.move(ctx, bathFx.DAY, '16:40');
    const again = await post(ctx);
    assert.equal(again.body.data.sentAt, first.body.data.sentAt);
    assert.equal(signals(ctx.db).length, 1);
    const card = await ctx.call('GET', `${API}/me/session`);
    assert.deepEqual([card.body.data.arrivalSignal.state, card.body.data.arrivalSignal.label], ['sent', 'L’équipe est prévenue · 16 h 30']);
  } finally { await ctx.close(); }
  const done = await bathFx.startBath({ at: [bathFx.DAY, '18:00'] });
  try {
    await done.open();
    done.state.booking = bathFx.newBooking({ arrivedAt: '2099-07-07T17:55:00+02:00' }); // date-literal-ok: the fixture's own day
    const refused = await post(done);
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'ARRIVAL_DONE']);
    done.state.booking = bathFx.newBooking();
    bathFx.move(done, bathFx.DAY, '21:00');
    const over = await post(done);
    assert.deepEqual([over.status, over.body.error.code], [409, 'SIGNAL_CLOSED']);
  } finally { await done.close(); }
});

test('a visitor, who has no stay and no session of an outside bath, is refused', async () => {
  const ctx = await bathFx.startBath();
  try {
    const refused = await ctx.call('POST', `${API}/arrival-signal`, {});
    assert.equal(refused.status, 401);
  } finally { await ctx.close(); }
});

test('a visitor session (the lodging’s QR, no stay link) is refused with STAY_REQUIRED, never a server error, and stores nothing', async () => {
  forget();
  // The real limiter of the route: its key must not read a visitor's missing stay.
  const ctx = await bathFx.startBath({ api: { limiters: { arrivalTime: createGuestLimiters().arrivalTime } } });
  try {
    const code = enable(null, ctx.db, 1);
    const visitor = await ctx.call('POST', `${API}/sessions`, { lodgingCode: code });
    assert.equal(visitor.status, 200, JSON.stringify(visitor.body));
    assert.equal(visitor.body.data.mode, 'visitor', JSON.stringify(visitor.body));
    const refused = await post(ctx);
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'STAY_REQUIRED');
    assert.equal(signals().length, 0);
  } finally { await ctx.close(); }
});

async function openDemo(moment = 'preArrival') {
  const pushes = [];
  const ctx = await startApi(db, {
    commit: require('../../../domains/reservations/utils/extraSale'),
    push: () => ({ sendToPref: async (key, payload) => { pushes.push({ key, payload }); return { sent: 1 }; } }),
    guestHost: 'sejour.example.test',
  });
  const teardown = livePlugins(ctx.api, { card: fakeProvider() });
  createLodgingsModel(db).save(9701, { enabled: true });
  const link = createDemoLinkModel(db).ensure(ctx.clock.now);
  await ctx.call('POST', `${API}/sessions/demo`, { demoToken: link.token });
  const switched = await ctx.call('POST', `${API}/sessions/demo/switch`, { propertyId: 9701, moment });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  return { ...ctx, pushes, close: async () => { await ctx.close(); teardown(); } };
}

test('rule 10 — a demo session shows the button in the arrival moment, plays the confirmation, and stores and pushes nothing', async () => {
  forget();
  const ctx = await openDemo();
  try {
    assert.equal((await ctx.call('GET', `${API}/me`)).body.data.arrivalSignal.state, 'open');
    const sent = await post(ctx);
    assert.deepEqual([sent.status, sent.body.data.demo], [200, true], JSON.stringify(sent.body));
    const again = await post(ctx);
    assert.equal(again.body.data.sentAt, sent.body.data.sentAt);
    assert.equal(signals().length, 0);
    await flush();
    assert.deepEqual(ctx.pushes, []);
    assert.equal((await ctx.call('GET', `${API}/me`)).body.data.arrivalSignal.state, 'sent');
  } finally { await ctx.close(); }
});

test('rule 10 — a demo session on another moment of the stay has no button', async () => {
  const ctx = await openDemo('stay');
  try {
    assert.equal((await ctx.call('GET', `${API}/me`)).body.data.arrivalSignal, undefined);
    assert.equal((await post(ctx)).status, 403);
  } finally { await ctx.close(); }
});
