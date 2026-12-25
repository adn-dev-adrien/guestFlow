// specs/guest-app/guest-app-bath-home-scheduling.md rule 24 (reads rules 1, 4-5; loop dec3 guest-shop-9) — what a stay includes of a bath is ONE server state `{ total, placed }` hours, read
// by the home's card, the shop's tile and the picker: an hour the stay holds and has not placed is never also « déjà utilisée », and each slot carries the price it would
// cost once the included hours are gone (`fullPriceLabel`), so the picker tags « Offert » only on the first `total - placed` hours.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addBath, db, isoPlus, openOrdering, seedStay, sell,
} = fx;
const { skipWithout } = require('../../sdk/testing');

const BATH = addBath({ id: 4731, freeMinutes: { 1: 60 } });
sell('resource', BATH, { maxQuantity: 6 });
db.prepare(`UPDATE resources SET heatUpMinutes = 0, heatRetentionMinutes = 0, turnoverMinutes = 0, showsPlanningCard = 1 WHERE id = ?`).run(BATH);

const hold = (stayId, hours, sessions = []) => db.prepare(`INSERT INTO reservation_resources
  (reservationId, resourceId, quantity, unitPrice, billedUnits, totalPrice, offered, inComplement, sessions)
  VALUES (?, ?, ?, 30, ?, 0, 1, 0, ?)`).run(stayId, BATH, hours, hours, JSON.stringify(sessions));

function withBath(name, fn) {
  test(name, { skip: skipWithout(['hourly-resources']) }, async () => {
    db.prepare('DELETE FROM resource_bookings').run();
    db.prepare('DELETE FROM reservation_resources').run();
    const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
    const ctx = await openOrdering(stayId);
    try {
      const shop = (await ctx.call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items).find((i) => i.id === BATH);
      const slots = (await ctx.call('GET', `/public/v1/guest/shop/resources/${BATH}/slots`)).body.data;
      const card = (await ctx.call('GET', '/public/v1/guest/me')).body.data.bath[0];
      await fn({ stayId, shop, slots, card, ...ctx });
    } finally {
      await ctx.close();
    }
  });
}

const stateOf = ({ shop, slots, card }) => [shop.includedHours, slots.included, card.included];

withBath('an offered hour nobody placed: 1 hour included, none placed, told once as offered', async (read) => {
  stateOf(read).forEach((state) => assert.deepEqual(state, { total: 1, placed: 0 }));
  assert.match(read.slots.freeLabel, /offerte/);
  assert.doesNotMatch(read.shop.freeLeftLabel, /utilisée/);
  assert.ok(read.slots.days.flatMap((d) => d.slots).length > 0);
  assert.equal(read.slots.days.flatMap((d) => d.slots).every((s) => s.fullPriceLabel && s.fullPriceLabel !== s.priceLabel), true, 'each slot says what it costs once the hour is gone');
});

test('a held hour not placed is « à programmer » on the tile and the picker, and the same state on the home', { skip: skipWithout(['hourly-resources']) }, async () => {
  db.prepare('DELETE FROM resource_bookings').run();
  db.prepare('DELETE FROM reservation_resources').run();
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  hold(stayId, 1);
  const ctx = await openOrdering(stayId);
  try {
    const shop = (await ctx.call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items).find((i) => i.id === BATH);
    const slots = (await ctx.call('GET', `/public/v1/guest/shop/resources/${BATH}/slots`)).body.data;
    const card = (await ctx.call('GET', '/public/v1/guest/me')).body.data.bath[0];
    [shop.includedHours, slots.included, card.included].forEach((state) => assert.deepEqual(state, { total: 1, placed: 0 }));
    assert.doesNotMatch(shop.freeLeftLabel || '', /utilisée/);
    assert.match(shop.freeLeftLabel, /à programmer/);
    assert.equal(slots.freeLabel, undefined, 'the used-up wording is not said beside « à programmer »');
    assert.match(slots.includedLabel, /à programmer/);
  } finally { await ctx.close(); }
});

test('the hour placed on a session is placed in the state', { skip: skipWithout(['hourly-resources']) }, async () => {
  db.prepare('DELETE FROM resource_bookings').run();
  db.prepare('DELETE FROM reservation_resources').run();
  const stayId = seedStay({ start: 5, end: 9, checkedIn: 0 });
  hold(stayId, 1, [{ date: isoPlus(6), start: '18:00', end: '19:00' }]);
  const ctx = await openOrdering(stayId);
  try {
    const slots = (await ctx.call('GET', `/public/v1/guest/shop/resources/${BATH}/slots`)).body.data;
    assert.deepEqual(slots.included, { total: 1, placed: 1 });
  } finally { await ctx.close(); }
});
