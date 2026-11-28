// specs/guest-app/guest-app.md rules 82, 114 (loop r2 R2-10, R2-2a) — the offered minutes the stay's lines took count in front of an order only
// when they sit in hours the stay holds unplaced, and only inside the held part of the session the order cuts.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout } = require('../../sdk/testing');

const BATH = addBath({ id: 3894, price: 30, freeMinutes: { 1: 60 } });
sell('resource', BATH);
db.prepare("UPDATE resources SET hourlyNextDayRate = 20, hourlyEveningStart = '20:00', hourlyEveningRate = 50, hourlyNextEveningRate = 30, showsPlanningCard = 1 WHERE id = ?").run(BATH);

async function quote(line, sessions) {
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  db.prepare(`INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement, sessions)
    VALUES (?, ?, ?, ?, ?, 'per_hour', ?, 0, 0, ?)`).run(stayId, BATH, line.q, line.u, line.b, line.t, line.s ? JSON.stringify(line.s) : null);
  db.prepare('UPDATE reservations SET finalPrice = finalPrice + ?, balanceAmount = balanceAmount + ? WHERE id = ?').run(line.t, line.t, stayId);
  const ctx = await openOrdering(stayId);
  try {
    const q = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: [{ kind: 'resource', id: BATH, sessions }] });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    return q.body.data.total;
  } finally { await ctx.close(); }
}
const placedFree = [{ date: isoPlus(5), start: '14:00', end: '15:00' }];

test('R2-2a — the free hour already placed elsewhere: the held evening hours rank from the first (20 + 10)', { skip: skipWithout(['hourly-resources']) }, async () => {
  assert.equal(await quote({ q: 3, u: 25, b: 2, t: 50, s: placedFree }, [{ date: isoPlus(6), start: '20:00', end: '22:00' }]), 30);
});

test('R2-10 — the free hour placed elsewhere is no rank of the held part: the rest is the second rank (20)', { skip: skipWithout(['hourly-resources']) }, async () => {
  assert.equal(await quote({ q: 2, u: 30, b: 1, t: 30, s: placedFree }, [{ date: isoPlus(6), start: '14:00', end: '16:00' }]), 20);
});

test('R2-10 — the free hour taken by an earlier session of the order is no rank of the cut one (20)', { skip: skipWithout(['hourly-resources']) }, async () => {
  assert.equal(await quote({ q: 2, u: 30, b: 1, t: 30 }, [{ date: isoPlus(6), start: '14:00', end: '15:00' }, { date: isoPlus(7), start: '14:00', end: '16:00' }]), 20);
});

test('R2-10 — the free hour unplaced inside the cut session is no rank (20)', { skip: skipWithout(['hourly-resources']) }, async () => {
  assert.equal(await quote({ q: 2, u: 30, b: 1, t: 30 }, [{ date: isoPlus(6), start: '14:00', end: '17:00' }]), 20);
});
