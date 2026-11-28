// specs/guest-app/guest-app.md rules 82, 114 (loop r2 R2-10) — a bath block running past the hours the stay holds is ONE continuous bath: the hours beyond the held ones are priced at the following-hours rate, the rank continuing after the held hours, never restarting at the first-hour rate.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout } = require('../../sdk/testing');

const BATH = addBath({ id: 3893, price: 30 });
sell('resource', BATH);
db.prepare('UPDATE resources SET hourlyNextDayRate = 20, showsPlanningCard = 1 WHERE id = ?').run(BATH);

// The stay holds 2 h of the bath, sold and not placed (30 + 20 = 50 €).
function stayHolding(hours, total) {
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  db.prepare(`INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement)
    VALUES (?, ?, ?, ?, ?, 'per_hour', ?, 0, 0)`).run(stayId, BATH, hours, total / hours, hours, total);
  db.prepare('UPDATE reservations SET finalPrice = finalPrice + ?, balanceAmount = balanceAmount + ? WHERE id = ?').run(total, total, stayId);
  return stayId;
}

test('R2-10 — 3 h ordered on a stay holding 2 h: the third hour is the third rank (20 €), not a new first hour (30 €)', { skip: skipWithout(['hourly-resources']) }, async () => {
  const stayId = stayHolding(2, 50);
  const ctx = await openOrdering(stayId);
  try {
    const lines = [{ kind: 'resource', id: BATH, sessions: [{ date: isoPlus(6), start: '14:00', end: '17:00' }] }];
    const quoted = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines });
    assert.equal(quoted.status, 200, JSON.stringify(quoted.body));
    assert.equal(quoted.body.data.total, 20);
    const placed = await ctx.call('POST', '/public/v1/guest/orders', { lines, payment: 'note' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const rows = db.prepare('SELECT quantity, totalPrice FROM reservation_resources WHERE reservationId = ? ORDER BY lineId').all(stayId);
    assert.deepEqual(rows.map((r) => [r.quantity, r.totalPrice]), [[2, 50], [1, 20]], 'the held line is untouched, the hour beyond it is the third rank, written as quoted');
  } finally { await ctx.close(); }
});

test('R2-10 — a stay holding nothing prices the order from its first rank, as before', { skip: skipWithout(['hourly-resources']) }, async () => {
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  const ctx = await openOrdering(stayId);
  try {
    const lines = [{ kind: 'resource', id: BATH, sessions: [{ date: isoPlus(7), start: '14:00', end: '16:00' }] }];
    const quoted = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines });
    assert.equal(quoted.body.data.total, 50);
  } finally { await ctx.close(); }
});
