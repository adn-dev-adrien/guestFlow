// specs/guest-app/guest-app-baby-bed-offer.md rule 6bis — the cots booked in the app are collected at arrival: the « Lit bébé » line sits in the arrival complement
// (as « Ajouter au complément » would route it), the balance does not grow; a Booking stay adds nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openBaby, book, db } = require('./babyBedFixtures');

// Required lazily: the fixtures wire the core first.
const complementOf = (id) => require('../../../domains/reservations/models/reservationsModelShared')
  .arrivalComplementDetailFromReservation(require('../../../domains/reservations/models/reservationsModel').getByIdWithDetails(id));
const cotLines = (id) => complementOf(id).detail.filter((line) => /Lit bébé/.test(line.label));
const balanceOf = (id) => Number(db.prepare('SELECT balanceAmount FROM reservations WHERE id = ?').get(id).balanceAmount);

async function withBaby(args, fn) {
  const ctx = await openBaby(args);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

for (const platform of ['Airbnb', 'direct']) {
  test(`rule 6bis: ${platform} stay — 2 cots land in the arrival complement, the balance does not grow`, () => withBaby({ babies: 2, cots: 2, platform }, async (ctx) => {
    const balance = balanceOf(ctx.stayId);
    const complement = complementOf(ctx.stayId).amount;
    const res = await book(ctx, 2);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const lines = cotLines(ctx.stayId);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].amount, 10);
    assert.equal(complementOf(ctx.stayId).amount, complement + 10);
    assert.equal(balanceOf(ctx.stayId), balance);
  }));
}

test('rule 6bis: a Booking stay (cot free) adds nothing to the complement', () => withBaby({ babies: 1, cots: 2, platform: 'Booking' }, async (ctx) => {
  const complement = complementOf(ctx.stayId).amount;
  const res = await book(ctx, 1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(cotLines(ctx.stayId).length, 0);
  assert.equal(complementOf(ctx.stayId).amount, complement);
}));

test('rule 6bis: cots already on the fiche keep their place — the grown line follows the stored routing', () => withBaby({ babies: 2, cots: 3, platform: 'Airbnb', babyBeds: 1 }, async (ctx) => {
  const res = await book(ctx, 1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const line = db.prepare("SELECT ro.inComplement FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND o.autoOptionType = 'baby_bed'").get(ctx.stayId);
  assert.equal(Number(line ? line.inComplement : 0), 0);
}));
