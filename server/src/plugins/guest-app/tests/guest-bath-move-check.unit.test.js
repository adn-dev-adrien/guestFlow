// specs/guest-app/guest-app-bath-home-scheduling.md rule 23 and specs/resources/resource-ignition-task.md rule 9 — `GET /shop/resources/:id/move-check`:
// before it opens the change of a session, the app asks whether the stay still has a session that can be moved. A session being lit (its ignition time
// passed) or lit (its « Démarrer » ticked) cannot; the answer is the server's, with its sentence in the guest's language.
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
const SENTENCE = 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.';

function withStay(name, fn) {
  test(name, { skip: skipWithout(['hourly-resources']) }, async () => {
    db.prepare('DELETE FROM resource_bookings').run();
    db.prepare('DELETE FROM reservation_resources').run();
    const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
    const ctx = await openOrdering(stayId);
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

withStay('rule 23 — every session to come is past its ignition time: not movable, the server\'s sentence', async ({ stayId, call }) => {
  setHeat(HEAT_PAST);
  place(stayId, [{ date: isoPlus(6), start: '18:00', end: '19:00' }]);
  const answer = await check(call);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body.data, { movable: false, message: SENTENCE });
});

withStay('rule 23 — a ticked « Démarrer » refuses before the ignition time', async ({ stayId, call }) => {
  setHeat(0);
  place(stayId, [{ date: isoPlus(6), start: '18:00', end: '19:00', ignitionDone: true }]);
  assert.equal((await check(call)).body.data.movable, false);
});

withStay('rule 23 — one session still free keeps the change open', async ({ stayId, call }) => {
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
