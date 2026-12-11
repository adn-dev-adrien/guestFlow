// specs/guest-app/guest-app-arrival-signal.md rules 1-4 — when « Signaler mon arrivée » shows: planned arrival − 3 h until the arrival is validated or the day ends, a stay and a bath session.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const bathFx = require('./bathSessionFixtures');
const signal = require('../arrivalSignal');

const {
  db, openArrival, wallClockToDate, addDaysToIsoDate, todayIso,
} = fx;
const API = '/public/v1/guest';
const at = (date, time) => wallClockToDate(date, time);

// A date written out only for the pure helpers: they read no calendar.
const DAY = '2099-07-07'; // date-literal-ok: a pure function's input, never compared with today

test('rule 1 — a stay opens 3 h before the arrival hour on its fiche and ends at the Paris midnight', () => {
  const window = signal.stayWindow({ startDate: DAY, checkInTime: '16:00' });
  assert.equal(signal.parisOf(window.opensAt).time, '13:00');
  assert.deepEqual(signal.parisOf(window.closesAt), { date: '2099-07-08', time: '00:00' }); // date-literal-ok: the day after DAY
  assert.equal(signal.parisOf(signal.stayWindow({ startDate: DAY, checkInTime: '18:30' }).opensAt).time, '15:30', 'the hour the guest chose moves the window');
});

test('rule 1 — a bath session opens 3 h before its start and ends with it', () => {
  const sessionEnd = at(DAY, '21:00');
  const window = signal.sessionWindow({ date: DAY, start: '19:00', sessionEnd });
  assert.equal(signal.parisOf(window.opensAt).time, '16:00');
  assert.equal(window.closesAt.getTime(), sessionEnd.getTime());
  assert.deepEqual(signal.parisOf(signal.sessionWindow({ date: DAY, start: '22:00', sessionEnd: at(DAY, '24:00') }).closesAt), { date: '2099-07-08', time: '00:00' }); // date-literal-ok: the day after DAY
});

test('rules 2-3 — the state is read from the window, the validation and the stored instant', () => {
  const window = signal.stayWindow({ startDate: DAY, checkInTime: '16:00' });
  const read = (time, extra = {}) => signal.stateOf({ window, at: at(DAY, time), ...extra });
  assert.equal(read('12:59'), 'early');
  assert.equal(read('13:00'), 'open');
  assert.equal(read('23:59'), 'open');
  assert.equal(read('13:30', { signalledAt: '2099-07-07T12:00:00.000Z' }), 'sent'); // date-literal-ok: a recorded value
  assert.equal(read('13:30', { validated: true }), 'done');
  assert.equal(signal.stateOf({ window, at: at('2099-07-08', '00:00') }), 'closed'); // date-literal-ok: the day after DAY
});

// A stay session lives as long as its phase (rule 7 of the app): a test opens one at the hour it reads.
const meAt = async (time, { day = todayIso(), prepare = () => {} } = {}) => {
  const ctx = await openArrival({ daysAhead: 0, now: at(day, time) });
  try {
    prepare(ctx);
    return (await ctx.call('GET', `${API}/me`)).body.data;
  } finally { await ctx.close(); }
};

test('rule 3 — /me of a stay carries arrivalSignal only inside the window, in the guest’s words, with the hour the card repeats', async () => {
  assert.equal((await meAt('12:59')).arrivalSignal, undefined, 'before planned − 3 h: nothing');
  assert.deepEqual((await meAt('13:00')).arrivalSignal, {
    state: 'open', label: 'Signaler mon arrivée', title: 'Vous êtes arrivé ?', detail: 'Arrivée prévue à 16 h',
  });
});

test('rule 1 — the arrival hour the guest chose (the fiche’s) moves the window', async () => {
  const moved = (ctx) => db.prepare('UPDATE reservations SET checkInTime = ? WHERE id = ?').run('18:00', ctx.stayId);
  assert.equal((await meAt('14:00', { prepare: moved })).arrivalSignal, undefined, 'arrival moved to 18 h: opens at 15 h');
  assert.equal((await meAt('15:00', { prepare: moved })).arrivalSignal.detail, 'Arrivée prévue à 18 h');
});

test('rule 2 — the arrival SAS validated: gone', async () => {
  const validated = (ctx) => db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(new Date().toISOString(), ctx.stayId);
  assert.equal((await meAt('15:00', { prepare: validated })).arrivalSignal, undefined);
});

test('rule 2 — the button stays until the end of the arrival day and is gone the day after', async () => {
  assert.equal((await meAt('23:59')).arrivalSignal.state, 'open');
  assert.equal((await meAt('00:00', { day: addDaysToIsoDate(todayIso(), 1) })).arrivalSignal, undefined);
});

test('rules 1-3 — « Ma séance » carries it from start − 3 h to the end, and drops it once the arrival is marked', async () => {
  const ctx = await bathFx.startBath({ at: [bathFx.DAY, '15:59'] });
  try {
    await ctx.open();
    const read = async () => (await ctx.call('GET', `${API}/me/session`)).body.data.arrivalSignal;
    assert.equal(await read(), undefined, 'before 16:00: nothing');
    bathFx.move(ctx, bathFx.DAY, '16:00');
    await ctx.open();
    assert.deepEqual(await read(), { state: 'open', label: 'Signaler mon arrivée' });
    bathFx.move(ctx, bathFx.DAY, '20:00');
    assert.equal((await read()).state, 'open', 'during the session');
    ctx.state.booking = bathFx.newBooking({ arrivedAt: '2099-07-07T19:05:00+02:00' }); // date-literal-ok: the fixture's own day
    assert.equal(await read(), undefined, 'the arrival marked by the staff: gone');
  } finally { await ctx.close(); }
});

test('rule 2 — « Ma séance » drops it when the session ends', async () => {
  const ctx = await bathFx.startBath({ at: [bathFx.DAY, '20:59'] });
  try {
    await ctx.open();
    assert.equal((await ctx.call('GET', `${API}/me/session`)).body.data.arrivalSignal.state, 'open');
    bathFx.move(ctx, bathFx.DAY, '21:00');
    const card = await ctx.call('GET', `${API}/me/session`);
    assert.equal(card.body.data.arrivalSignal, undefined);
  } finally { await ctx.close(); }
});
