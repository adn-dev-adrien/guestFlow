// specs/guest-app/guest-app-baby-bed-offer.md « Composed stay » — a composed stay re-derives its cots from its composition: no offer, nothing written, never « booked ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { openBaby, book, meOf, row } = require('./babyBedFixtures');

async function composed(fn) {
  const ctx = await openBaby({ babies: 1, cots: 2 });
  const staySeams = require('../../../domains/reservations/utils/staySeams');
  const original = staySeams.stockPropertyIdsOf;
  try {
    staySeams.stockPropertyIdsOf = () => [ctx.propertyId];
    await fn(ctx);
  } finally {
    staySeams.stockPropertyIdsOf = original;
    await ctx.close();
  }
}

test('a composed stay gets no offer and a POST is refused OFFER_CLOSED, nothing written', () => composed(async (ctx) => {
  assert.equal((await meOf(ctx)).babyBedOffer, undefined);
  const before = row(ctx.stayId);
  const res = await book(ctx, 1);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'OFFER_CLOSED');
  assert.deepEqual([row(ctx.stayId).babyBeds, row(ctx.stayId).finalPrice], [before.babyBeds, before.finalPrice]);
}));

test('safety net: a save that does not store the cots asked rolls back and is never reported as booked', async () => {
  const ctx = await openBaby({ babies: 1, cots: 2 });
  const offerUtil = require('../../../domains/reservations/utils/babyBedOffer');
  const controller = require('../../../domains/reservations/controllers/reservationsController');
  const original = controller.performUpdate;
  try {
    controller.performUpdate = (id, body, options) => original(id, { ...body, babyBeds: 0 }, options);
    const before = row(ctx.stayId);
    const result = offerUtil.add(ctx.stayId, 1);
    assert.deepEqual([result.status, result.body.code], [409, 'OFFER_CLOSED']);
    assert.deepEqual([row(ctx.stayId).babyBeds, row(ctx.stayId).finalPrice], [before.babyBeds, before.finalPrice]);
  } finally {
    controller.performUpdate = original;
    await ctx.close();
  }
});

test('a failing preview never breaks /me: no offer', async () => {
  const ctx = await openBaby({ babies: 1, cots: 2 });
  const controller = require('../../../domains/reservations/controllers/reservationsController');
  const original = controller.performUpdate;
  const log = console.error;
  try {
    controller.performUpdate = () => { throw new Error('boom'); };
    console.error = () => {};
    const me = await ctx.call('GET', '/public/v1/guest/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.data.babyBedOffer, undefined);
  } finally {
    console.error = log;
    controller.performUpdate = original;
    await ctx.close();
  }
});
