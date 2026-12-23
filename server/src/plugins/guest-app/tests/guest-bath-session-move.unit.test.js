// specs/guest-app/guest-bath-session-move.md rules 1-6, 8-9, 13-14 — before heating a bath session moves to any free slot of the stay (earlier, later, another day);
// while it heats, later by one hour at most; once started, not at all. A free move records nothing, a heating one does; the push names it once.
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

const BATH = fx.addBath({ id: 177, price: 30 });
db.prepare("UPDATE resources SET hourlyEveningStart = '19:00', hourlyEveningRate = 40, heatUpMinutes = 0, openTime = '08:00', closeTime = '22:00' WHERE id = ?").run(BATH);
fx.sell('resource', BATH);
for (let property = 9701; property <= 9720; property += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(BATH, property);

const URL = '/public/v1/guest';
const sessionsOf = (id) => JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(id).sessions);
const slotsOf = (data, date) => ((data.days.find((day) => day.date === date) || { slots: [] }).slots);
const nextDay = (date) => fx.addDaysToIsoDate(date, 1);

async function withBath(start, fn, { ticked = false, ...options } = {}) {
  const ctx = await openArrival({ daysAhead: 3, ...options });
  try {
    const end = `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:${start.slice(3)}`;
    const sold = extraSale.sell(ctx.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: ctx.startDate, start, end, equipment: 2 }] }], { source: 'shop', now: ctx.at });
    assert.equal(sold.status, 200, JSON.stringify(sold));
    if (ticked) db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ?').run(JSON.stringify(sessionsOf(ctx.stayId).map((s) => ({ ...s, ignitionDone: true }))), ctx.stayId);
    await fn(ctx);
  } finally {
    db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(BATH);
    await ctx.close();
  }
}

test('rule 1 — before heating, any free slot of the stay: earlier, later and another day, the own slot left out', async () => {
  await withBath('17:00', async (ctx) => {
    const found = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=17:00`);
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.equal(found.body.data.regime, 'free');
    assert.equal(found.body.data.notice, null);
    const same = slotsOf(found.body.data, ctx.startDate).map((s) => s.start);
    assert.ok(same.includes('16:00') && same.includes('18:00'), `earlier and later the same day: ${same}`);
    assert.equal(same.includes('17:00'), false, 'the session is not its own target');
    assert.ok(slotsOf(found.body.data, nextDay(ctx.startDate)).length > 0, 'another day of the stay');
    assert.equal(slotsOf(found.body.data, ctx.startDate).find((s) => s.start === '18:00').priceLabel, 'Sans supplément');
  });
});

test('rules 1, 3 — a free move to another day records nothing and keeps the whole session; the push says it once', async () => {
  await withBath('17:00', async (ctx) => {
    const toDate = nextDay(ctx.startDate);
    const moved = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '17:00', to: '10:00', toDate, payment: 'none',
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const [session] = sessionsOf(ctx.stayId);
    assert.deepEqual([session.date, session.start, session.end, session.equipment], [toDate, '10:00', '11:00', 2]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_bath_shifts WHERE reservationId = ?').get(ctx.stayId).n, 0, 'a free move records nothing');
    await flush();
    const pushes = ctx.pushes.filter((p) => p.key === 'guest-arrival-time');
    assert.equal(pushes.length, 1);
    assert.match(pushes[0].payload.title, /^Séance déplacée — /);
    assert.match(pushes[0].payload.body, /17 h → .* 10 h/);
    assert.doesNotMatch(pushes[0].payload.body, /Bain en chauffe/);
    const history = db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC').all(ctx.stayId).map((h) => h.changedFields).join('|');
    assert.match(history, /Client — Mon séjour/);
  });
});

test('rule 2 — a heating session moves later only, one hour at most, the same day; the move is recorded and the push says « Bain en chauffe »', async () => {
  await withBath('17:00', async (ctx) => {
    const found = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=17:00`);
    assert.equal(found.body.data.regime, 'heating');
    assert.match(found.body.data.notice, /une heure plus tard au maximum/);
    assert.deepEqual(found.body.data.days.map((d) => d.date), [ctx.startDate], 'the same day only');
    assert.deepEqual(slotsOf(found.body.data, ctx.startDate).map((s) => s.start), ['18:00']);
    const away = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '17:00', to: '10:00', toDate: nextDay(ctx.startDate), payment: 'none',
    });
    assert.deepEqual([away.status, away.body.error.code], [409, 'SLOT_UNAVAILABLE']);
    const moved = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '17:00', to: '18:00', payment: 'none' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const [session] = sessionsOf(ctx.stayId);
    assert.deepEqual([session.start, session.ignitionDone], ['18:00', true], 'a lit bath stays lit');
    assert.equal(db.prepare('SELECT originalStart FROM guest_bath_shifts WHERE reservationId = ?').get(ctx.stayId).originalStart, '17:00');
    await flush();
    assert.match(ctx.pushes.filter((p) => p.key === 'guest-arrival-time').at(-1).payload.body, /Bain en chauffe/);
  }, { ticked: true });
});

test('rule 3 — a session holding a heating record stays in the heating regime even when its ignition hour is back in the future', async () => {
  await withBath('17:00', async (ctx) => {
    const moved = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '17:00', to: '18:00', payment: 'none' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    db.prepare('UPDATE reservation_resources SET sessions = ? WHERE reservationId = ?').run(JSON.stringify(sessionsOf(ctx.stayId).map(({ ignitionDone, ...s }) => s)), ctx.stayId);
    const again = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=18:00`);
    assert.equal(again.body.data.regime, 'heating');
  }, { ticked: true });
});

test('rule 4 — a session whose start has passed is not movable', async () => {
  await withBath('17:00', async (ctx) => {
    const found = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=17:00`);
    assert.deepEqual([found.body.data.regime, found.body.data.movable, found.body.data.days.length], ['started', false, 0]);
    assert.match(found.body.data.message, /a commencé/);
    const refused = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '17:00', to: '18:00', payment: 'none' });
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'SESSION_MOVE_LOCKED']);
  }, { now: fx.wallClockToDate(fx.addDaysToIsoDate(fx.todayIso(), 3), '17:00'), daysAhead: 3 });
});

test('rule 8 — the confirmation flag is never read from a guest request', async () => {
  await withBath('17:00', async (ctx) => {
    const forged = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '17:00', to: '18:00', payment: 'none', confirmHeatingMove: true,
    });
    assert.equal(forged.status, 400, JSON.stringify(forged.body));
    const forgedShift = await ctx.call('POST', `${URL}/arrival-time`, {
      time: '16:00', payment: 'none', bathShifts: [{ resourceId: BATH, date: ctx.startDate, start: '17:00', to: '18:00', heating: true }],
    });
    assert.equal(forgedShift.status, 400, JSON.stringify(forgedShift.body));
    assert.deepEqual(sessionsOf(ctx.stayId).map((s) => s.start), ['17:00']);
  });
});

test('rule 11 — a move to the evening owes the difference, back to the day lowers the note (uncollected), the sheet says so before the confirmation', async () => {
  await withBath('17:00', async (ctx) => {
    const evening = slotsOf((await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=17:00`)).body.data, ctx.startDate).find((s) => s.start === '19:00');
    assert.ok(evening.supplement > 0 && /soirée/.test(evening.priceLabel), JSON.stringify(evening));
    const up = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '17:00', to: '19:00', payment: 'note', acceptedTotal: evening.supplement });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const back = slotsOf((await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=19:00`)).body.data, ctx.startDate).find((s) => s.start === '17:00');
    assert.match(back.noteChangeLabel, /Votre note baisse de/);
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '16:00', bathShifts: [{ resourceId: BATH, date: ctx.startDate, start: '19:00', to: '17:00' }] });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.deepEqual([quote.body.data.total, quote.body.data.canNote], [0, false]);
    assert.match(quote.body.data.bathNotice, /Votre note baisse de/);
    db.prepare("UPDATE reservations SET complementPaid = 1, complementPaidDate = '2026-12-01' WHERE id = ?").run(ctx.stayId); // date-literal-ok: a recorded value
    const kept = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '16:00', bathShifts: [{ resourceId: BATH, date: ctx.startDate, start: '19:00', to: '17:00' }] });
    assert.equal(kept.body.data.bathNotice, 'Le supplément déjà réglé n’est pas remboursable.');
    const moved = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '19:00', to: '17:00', payment: 'none', acceptedTotal: 0 });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(row(ctx.stayId).finalPrice >= 0, true);
    const again = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '16:00', bathShifts: [{ resourceId: BATH, date: ctx.startDate, start: '17:00', to: '19:00' }] });
    assert.equal(again.body.data.total, 0, 'a band already paid owes nothing twice');
  });
});

test('rule 13 — the channel is « Heures d’arrivée, de départ et séances », the key unchanged', async () => {
  const labelOf = require('../index');
  assert.ok(labelOf);
  const source = require('node:fs').readFileSync(require.resolve('../index'), 'utf8');
  assert.match(source, /key: PUSH_CHANNEL, label: 'Heures d’arrivée, de départ et séances'/);
});

test('rule 7 — a move before the arrival hour is not offered: the arrival sheet lists the targets at or after the new hour, on any day of the stay', async () => {
  await withBath('17:00', async (ctx) => {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '18:00' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const [session] = quote.body.data.bath.sessions;
    assert.equal(session.regime, 'free');
    const arrivalDay = slotsOf(session, ctx.startDate).map((s) => s.start);
    assert.ok(arrivalDay.length > 0 && arrivalDay.every((start) => start >= '18:00'), `nothing before 18:00 on the arrival day: ${arrivalDay}`);
    assert.ok(slotsOf(session, nextDay(ctx.startDate)).length > 0, 'the other days stay open');
  });
});
