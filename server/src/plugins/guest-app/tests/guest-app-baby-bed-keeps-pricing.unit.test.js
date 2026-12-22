// specs/guest-app/guest-app-baby-bed-offer.md rule 5 (money) — booking a cot adds ONLY its line: a stay stored at prices that differ from today's tariff keeps them,
// and the amount announced to the guest is the one written.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  openBaby, book, meOf, db, row,
} = require('./babyBedFixtures');

const cotLine = (id) => db.prepare("SELECT ro.* FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND o.autoOptionType = 'baby_bed'").get(id);

test('a tariff that moved since the stay was priced: only the cot line is added, nothing else is repriced', async () => {
  const ctx = await openBaby({ babies: 2, cots: 2 });
  try {
    // A stay sold at a figure today's engine no longer reproduces (tariff moved, price agreed by hand): the whole-stay reprice would read this drift as the cot's price.
    db.prepare('UPDATE pricing_rules SET pricePerNight = 200 WHERE propertyId = ?').run(ctx.propertyId);
    db.prepare('UPDATE reservations SET finalPrice = finalPrice + 50, balanceAmount = balanceAmount + 50 WHERE id = ?').run(ctx.stayId);
    const before = row(ctx.stayId);
    const offer = (await meOf(ctx)).babyBedOffer;
    assert.equal(offer.unitPrice, 5, 'the announced price is the cot line, not the drift of the whole stay');
    const res = await book(ctx, 2);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = row(ctx.stayId);
    assert.equal(after.finalPrice, before.finalPrice + 10);
    assert.equal(after.babyBeds, 2);
    assert.equal(cotLine(ctx.stayId).totalPrice, 10);
    assert.match(res.body.data.confirmation, /10,00\s€/);
    ['accommodationPrice', 'balanceAmount', 'depositAmount', 'touristTax'].forEach((field) => {
      if (field in before) assert.equal(after[field], before[field], field);
    });
  } finally {
    await ctx.close();
  }
});
