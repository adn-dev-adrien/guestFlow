// specs/pricing/hourly-absences.md rules 7, 9, 10 — a bath session the guest moves in « Mon séjour » is not offered a slot inside an absence; a session already heating keeps the overlap alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const fx = require('./guestArrivalFixtures');

const { db, openArrival } = fx;
const extraSale = require('../../../domains/reservations/utils/extraSale');

const BATH = fx.addBath({ id: 178, price: 30 });
db.prepare("UPDATE resources SET heatUpMinutes = 0, openTime = '08:00', closeTime = '22:00' WHERE id = ?").run(BATH);
fx.sell('resource', BATH);
for (let property = 9701; property <= 9710; property += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(BATH, property);

test('rules 7, 9 — the slots of a move skip the absence, and moving into it is refused', async () => {
  const ctx = await openArrival({ daysAhead: 3 });
  try {
    const sold = extraSale.sell(ctx.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: ctx.startDate, start: '17:00', end: '18:00' }] }], { source: 'shop', now: ctx.at });
    assert.equal(sold.status, 200, JSON.stringify(sold));
    db.prepare('INSERT INTO operator_absences (startAt, endAt) VALUES (?, ?)').run(`${ctx.startDate}T19:00`, `${ctx.startDate}T21:00`);
    const found = await ctx.call('GET', `/public/v1/guest/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=17:00`);
    assert.equal(found.status, 200, JSON.stringify(found.body));
    const starts = found.body.data.days.find((d) => d.date === ctx.startDate).slots.filter((s) => !s.taken).map((s) => s.start);
    assert.ok(starts.includes('18:00') && starts.includes('21:00'), String(starts));
    assert.equal(starts.includes('19:00') || starts.includes('20:00'), false, String(starts));
    assert.equal(JSON.stringify(found.body).includes('absent'), false);
    const refused = await ctx.call('POST', `/public/v1/guest/shop/resources/${BATH}/shifts`, { date: ctx.startDate, start: '17:00', to: '19:00', payment: 'none' });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
  } finally {
    db.prepare('DELETE FROM operator_absences').run();
    await ctx.close();
  }
});
