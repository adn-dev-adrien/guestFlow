// specs/guest-app/guest-app-bath-home-scheduling.md rule 23 (amended by guest-bath-session-move.md rule 4) — `GET /shop/resources/:id/move-check`:
// before it opens the change of a session, the app asks whether the stay still has a session that can be moved. Only a session that has started cannot (a
// heating one moves one hour later at most); the answer is the server's, with its sentence in the guest's language.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout } = require('../../sdk/testing');

const BATH = addBath({ id: 4731, freeMinutes: { 1: 60 } });
sell('resource', BATH, { maxQuantity: 6 });
const HEAT_PAST = 60 * 24 * 30; // a month: every session of the stay is already being lit
const setHeat = (minutes) => db.prepare('UPDATE resources SET heatUpMinutes = ?, showsPlanningCard = 1 WHERE id = ?').run(minutes, BATH);
const place = (stayId, sessions) => db.prepare(`INSERT INTO reservation_resources
  (reservationId, resourceId, quantity, unitPrice, billedUnits, totalPrice, offered, inComplement, sessions) VALUES (?, ?, ?, 30, ?, 0, 1, 0, ?)`)
  .run(stayId, BATH, sessions.length || 1, sessions.length || 1, JSON.stringify(sessions));
const SENTENCE = 'La séance a commencé : elle ne peut plus être déplacée.';

function withStay(name, fn, { now = null } = {}) {
  test(name, { skip: skipWithout(['hourly-resources']) }, async () => {
    db.prepare('DELETE FROM resource_bookings').run();
    db.prepare('DELETE FROM reservation_resources').run();
    const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
    const ctx = await openOrdering(stayId, now ? { now: now() } : {});
    try { await fn({ stayId, ...ctx }); } finally { await ctx.close(); }
  });
}
const check = (call) => call('GET', `/public/v1/guest/shop/resources/${BATH}/move-check`);

withStay('rule 23 — nothing placed, or a session before its ignition time: the change may open', async ({ stayId, call }) => {
  setHeat(0);
  assert.deepEqual((await check(call)).body.data, { movable: true, message: null });
  place(stayId, [{ date: isoPlus(6), start: '18:00', end: '19:00' }]);
  assert.deepEqual((await check(call)).body.data, { movable: true, message: null });
});

withStay('rule 4 — a session being lit or lit still moves (a warning of its own): the change may open', async ({ stayId, call }) => {
  setHeat(HEAT_PAST);
  place(stayId, [{ date: isoPlus(6), start: '18:00', end: '19:00', ignitionDone: true }]);
  assert.deepEqual((await check(call)).body.data, { movable: true, message: null });
});

withStay('rule 4 — every session to come has started: not movable, the server\'s sentence', async ({ stayId, call }) => {
  setHeat(0);
  place(stayId, [{ date: isoPlus(6), start: '18:00', end: '19:00' }]);
  const answer = await check(call);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body.data, { movable: false, message: SENTENCE });
}, { now: () => require('../../../domains/reservations/utils/stayWindow').wallClockToDate(isoPlus(6), '18:30') });

withStay('rule 23 — one session still to come keeps the change open', async ({ stayId, call }) => {
  setHeat(0);
  place(stayId, [
    { date: isoPlus(6), start: '18:00', end: '19:00', ignitionDone: true },
    { date: isoPlus(7), start: '18:00', end: '19:00' },
  ]);
  assert.equal((await check(call)).body.data.movable, true);
});

withStay('rule 23 — a resource the shop does not sell is 404', async ({ call }) => {
  const answer = await call('GET', '/public/v1/guest/shop/resources/999999/move-check');
  assert.equal(answer.status, 404);
});
