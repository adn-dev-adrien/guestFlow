// specs/guest-app/guest-app-arrival-time.md rules 32-40 and guest-app-bath-home-scheduling.md rules 21, 23, amended by guest-bath-session-move.md rules 1-5 — a bath session
// that is HEATING moves LATER only, by at most one hour in total from the first start of its heating shift, the planning judging; the evening difference is quoted with the
// surcharge; « Changer une séance » goes through the same code. Every session here is ticked « Démarrer » (heating); the free regime has its own suite.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

// Every case here moves a bath session: the session is hourly-resources' own.
if (!requirePlugins(['hourly-resources'])) return;
const fx = require('./guestArrivalFixtures');

const {
  db, flush, openArrival, row,
} = fx;
const extraSale = require('../../../domains/reservations/utils/extraSale');

const BATH = fx.addBath({ id: 77, price: 30 });
db.prepare("UPDATE resources SET hourlyEveningStart = '19:00', hourlyEveningRate = 40, heatUpMinutes = 0 WHERE id = ?").run(BATH);
// A second bath whose slots are every half hour: the planning judges every start, so two moves of 30 minutes can follow one another.
const HALF = fx.addBath({ id: 78, price: 30 });
db.prepare('UPDATE resources SET slotDuration = 30, minimumUsageMinutes = 30, heatUpMinutes = 0 WHERE id = ?').run(HALF);
[BATH, HALF].forEach((resourceId) => {
  fx.sell('resource', resourceId);
  for (let property = 9701; property <= 9710; property += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(resourceId, property);
});

const URL = '/public/v1/guest';
const hhmm = (h, m = 0) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const sessionsOf = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions);
const startsOf = (found) => found.days.flatMap((day) => day.slots.map((slot) => slot.start));

// A stay with the bath sold at `start` (one hour, 2 pieces of equipment) on its arrival day.
async function withBath(start, fn, { bath = BATH, heated = true, ...options } = {}) {
  const ctx = await openArrival(options);
  try {
    const end = hhmm(Number(start.slice(0, 2)) + 1, Number(start.slice(3)));
    const sold = extraSale.sell(ctx.stayId, [{
      articleRef: `resource:${bath}`, quantity: 1, sessions: [{ date: ctx.startDate, start, end, equipment: 2 }],
    }], { source: 'shop', now: ctx.at });
    assert.equal(sold.status, 200, JSON.stringify(sold));
    if (heated) {
      const lit = sessionsOf(ctx.stayId).map((s) => ({ ...s, ignitionDone: true }));
      db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ?').run(JSON.stringify(lit), ctx.stayId);
    }
    await fn(ctx);
  } finally {
    // The bath is one resource for every stay of the suite: a test leaves it free for the next.
    db.prepare('DELETE FROM reservation_resources WHERE resourceId IN (?, ?)').run(BATH, HALF);
    await ctx.close();
  }
}

test('an arrival after the bath warns before saving and lists the later starts that are free (rules 32-34)', async () => {
  await withBath('17:00', async (ctx) => {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '17:30' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const [session] = quote.body.data.bath.sessions;
    assert.equal(session.message, 'Votre bain nordique est prévu à 17 h, avant votre arrivée.');
    assert.equal(session.movable, true);
    assert.deepEqual(startsOf(session), ['18:00'], 'the bath’s slots are one hour: the planning judges 17:30 off its grid');
    assert.match(session.days[0].slots[0].priceLabel, /Sans supplément/);
    assert.equal(session.regime, 'heating');
    assert.match(session.notice, /une heure plus tard au maximum/);
    const none = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:30' });
    const far = none.body.data.bath.sessions[0];
    assert.deepEqual([far.movable, startsOf(far).length, far.reason], [false, 0, 'far']);
    assert.match(far.reasonMessage, /une heure au plus/);
  });
});

test('hour and session move in one save: duration and equipment kept, history, push « Bain 17 h → 18 h », the first start recorded', async () => {
  await withBath('17:00', async (ctx) => {
    const bathShifts = [{
      resourceId: BATH, date: ctx.startDate, start: '17:00', to: '18:00',
    }];
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', bathShifts, payment: 'none' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(row(ctx.stayId).checkInTime, '18:00');
    const [session] = sessionsOf(ctx.stayId);
    assert.deepEqual([session.start, session.end, session.equipment], ['18:00', '19:00', 2]);
    assert.deepEqual(db.prepare('SELECT originalStart, currentStart FROM guest_bath_shifts WHERE reservationId = ?').get(ctx.stayId), { originalStart: '17:00', currentStart: '18:00' });
    await flush();
    const [push] = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.match(push.payload.body, /16 h → 18 h/);
    assert.match(push.payload.body, /Bain 17 h → 18 h/);
    assert.doesNotMatch(push.payload.body, /non déplacé/);
  });
});

test('never more than one hour in total, whatever the number of moves, and never earlier (rule 33)', async () => {
  await withBath('17:00', async (ctx) => {
    const shifts = (start) => ctx.call('GET', `${URL}/shop/resources/${HALF}/shifts?date=${ctx.startDate}&start=${start}`);
    assert.deepEqual(startsOf((await shifts('17:00')).body.data), ['17:30', '18:00']);
    const first = await ctx.call('POST', `${URL}/shop/resources/${HALF}/shifts`, { date: ctx.startDate, start: '17:00', to: '17:30', payment: 'none' });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const after = await shifts('17:30');
    assert.deepEqual(startsOf(after.body.data), ['18:00'], 'counted from the first stored start: only 30 minutes are left');
    const second = await ctx.call('POST', `${URL}/shop/resources/${HALF}/shifts`, { date: ctx.startDate, start: '17:30', to: '18:00', payment: 'none' });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    const spent = await shifts('18:00');
    assert.deepEqual([spent.body.data.movable, startsOf(spent.body.data)], [false, []]);
    const earlier = await ctx.call('POST', `${URL}/shop/resources/${HALF}/shifts`, { date: ctx.startDate, start: '18:00', to: '17:00', payment: 'none' });
    assert.deepEqual([earlier.status, earlier.body.error.code], [409, 'SLOT_UNAVAILABLE']);
    assert.deepEqual(sessionsOf(ctx.stayId).map((s) => s.start), ['18:00']);
  }, { bath: HALF });
});

test('a session already started cannot move (rule 4): the hour is accepted, the bath stays and the push says it', async () => {
  await withBath('17:00', async (ctx) => {
    const sessions = sessionsOf(ctx.stayId);
    assert.equal(sessions.length, 1);
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '17:30' });
    const [session] = quote.body.data.bath.sessions;
    assert.deepEqual([session.movable, session.regime], [true, 'heating']);
  });
  await withBath('17:00', async (ctx) => {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:00' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const [session] = quote.body.data.bath.sessions;
    assert.deepEqual([session.movable, session.reason], [false, 'started']);
    assert.match(session.reasonMessage, /a commencé/);
    const refused = await ctx.call('POST', `${URL}/arrival-time`, {
      time: '18:00', payment: 'none', bathShifts: [{ resourceId: BATH, date: ctx.startDate, start: '17:00', to: '18:00' }],
    });
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'SESSION_MOVE_LOCKED']);
    const kept = await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none' });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.deepEqual(sessionsOf(ctx.stayId).map((s) => s.start), ['17:00']);
    await flush();
    const [push] = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.match(push.payload.body, /Bain à 17 h non déplacé/);
  }, { now: fx.wallClockToDate(fx.addDaysToIsoDate(fx.todayIso(), 1), '17:30') });
});

test('another booking of the bath takes a target away, the moved session is not its own neighbour', async () => {
  await withBath('17:00', async (ctx) => {
    const other = await openArrival({ daysAhead: 1 });
    try {
      extraSale.sell(other.stayId, [{
        articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: other.startDate, start: '18:00', end: '19:00' }],
      }], { source: 'shop', now: other.at });
    } finally { await other.close(); }
    const found = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=17:00`);
    assert.deepEqual([found.body.data.movable, startsOf(found.body.data)], [false, []], 'the 18:00 start is taken: the bath stays');
  }, { daysAhead: 1 });
});

test('a shift into the evening band owes the difference: quoted with the surcharge, written on the note as the shop’s own evening line (rule 36)', async () => {
  await withBath('18:00', async (ctx) => {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:30' });
    const [session] = quote.body.data.bath.sessions;
    const evening = session.days.flatMap((day) => day.slots).find((t) => t.start === '19:00');
    assert.ok(evening, JSON.stringify(session));
    assert.match(evening.priceLabel, /soirée/);
    // « Changer une séance » reads the same targets: the amount it owes is the server's, so the app can show the payment step before it sends anything.
    const read = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=18:00`);
    const eveningRead = read.body.data.days.flatMap((day) => day.slots).find((t) => t.start === '19:00');
    assert.ok(eveningRead.supplement > 0 && /€/.test(eveningRead.supplementLabel), JSON.stringify(eveningRead));
    const bathShifts = [{
      resourceId: BATH, date: ctx.startDate, start: '18:00', to: '19:00',
    }];
    const priced = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:30', bathShifts });
    assert.ok(priced.body.data.total > 0 && priced.body.data.canNote, JSON.stringify(priced.body));
    const saved = await ctx.call('POST', `${URL}/arrival-time`, {
      time: '18:30', bathShifts, payment: 'note', acceptedTotal: priced.body.data.total,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const line = db.prepare("SELECT fulfilmentRef, inComplement FROM reservation_custom_options WHERE reservationId = ? AND fulfilmentRef LIKE 'evening:resource:%'").get(ctx.stayId);
    assert.deepEqual(line && line.fulfilmentRef, `evening:resource:${BATH}`);
    assert.deepEqual(sessionsOf(ctx.stayId).map((s) => s.start), ['19:00']);
  });
});

test('« Changer une séance » alone shifts a session with the hour unchanged, free of supplement, on a stay that has started too (rule 35)', async () => {
  await withBath('17:00', async (ctx) => {
    db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(ctx.stayId);
    const moved = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '17:00', to: '18:00', payment: 'none' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(row(ctx.stayId).checkInTime, '16:00');
    assert.deepEqual(sessionsOf(ctx.stayId).map((s) => s.start), ['18:00']);
    await flush();
    const [push] = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.equal(push.payload.title, 'Séance déplacée — Lodge ' + ctx.propertyId);
    assert.match(push.payload.body, /17 h → 18 h/);
    assert.match(push.payload.body, /Bain en chauffe/);
    assert.doesNotMatch(push.payload.body, /→ 16 h/);
  }, { daysAhead: 0 });
});
