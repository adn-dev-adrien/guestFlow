// specs/guest-app/guest-app-arrival-signal.md rules 15-16 — what the staff reads: the fiche’s line, the planning’s chip until the SAS is validated; the signal validates nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const bathFx = require('./bathSessionFixtures');

const {
  db, openArrival, wallClockToDate, todayIso,
} = fx;
const API = '/public/v1/guest';
const ADMIN = '/api/guest-app';
const at = (time) => wallClockToDate(todayIso(), time);
const post = (ctx) => ctx.call('POST', `${API}/arrival-signal`, {});

test('rule 15 — the fiche reads « Arrivé à 16 h 42 (signalé par le client) », and the planning a chip « Arrivé 16 h 42 »', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  try {
    const none = await ctx.call('GET', `${ADMIN}/reservations/${ctx.stayId}/arrival-signal`);
    assert.deepEqual(none.body, { signal: null });
    await post(ctx);
    const fiche = await ctx.call('GET', `${ADMIN}/reservations/${ctx.stayId}/arrival-signal`);
    assert.deepEqual([fiche.body.signal.line, fiche.body.signal.chip], ['Arrivé à 16 h 42 (signalé par le client)', 'Arrivé 16 h 42']);
    const pending = await ctx.call('GET', `${ADMIN}/arrival-signals/pending`);
    assert.deepEqual(pending.body.signals, [{ reservationId: ctx.stayId, chip: 'Arrivé 16 h 42' }]);
  } finally { await ctx.close(); }
});

test('rule 16 — the signal validates nothing; once the SAS is validated the fiche keeps the line and the chip goes', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  try {
    await post(ctx);
    const row = db.prepare('SELECT arrivalSasDoneAt, checkInDone FROM reservations WHERE id = ?').get(ctx.stayId);
    assert.deepEqual([row.arrivalSasDoneAt, Number(row.checkInDone || 0)], [null, 0]);
    db.prepare('UPDATE reservations SET arrivalSasDoneAt = ? WHERE id = ?').run(new Date().toISOString(), ctx.stayId);
    assert.equal((await ctx.call('GET', `${ADMIN}/reservations/${ctx.stayId}/arrival-signal`)).body.signal.line, 'Arrivé à 16 h 42 (signalé par le client)');
    assert.deepEqual((await ctx.call('GET', `${ADMIN}/arrival-signals/pending`)).body.signals, []);
  } finally { await ctx.close(); }
});

test('rule 15 — a bath session’s passage reads the same line, and its chip goes once the arrival is marked', async () => {
  const ctx = await bathFx.startBath({ at: [bathFx.DAY, '18:42'] });
  try {
    await ctx.open();
    await ctx.call('POST', `${API}/arrival-signal`, {});
    const fiche = await ctx.call('GET', `${ADMIN}/resource-bookings/${bathFx.BOOKING_ID}/arrival-signal`);
    assert.equal(fiche.body.signal.line, 'Arrivé à 18 h 42 (signalé par le client)');
    assert.deepEqual((await ctx.call('GET', `${ADMIN}/arrival-signals/pending`)).body.signals, [{ resourceBookingId: bathFx.BOOKING_ID, chip: 'Arrivé 18 h 42' }]);
    ctx.state.booking = bathFx.newBooking({ arrivedAt: '2099-07-07T18:50:00+02:00' }); // date-literal-ok: the fixture's own day
    assert.deepEqual((await ctx.call('GET', `${ADMIN}/arrival-signals/pending`)).body.signals, []);
  } finally { await ctx.close(); }
});

test('rule 15 — an identifier that is no number is refused', async () => {
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  try {
    assert.equal((await ctx.call('GET', `${ADMIN}/reservations/abc/arrival-signal`)).status, 400);
  } finally { await ctx.close(); }
});
