// specs/linen/bathrobe-stay-option.md rules 6-7 — the shop's count is the order's `quantity`: bath linen (per person) sold for 3 of a party of 5 is billed for 3 persons,
// not 3 × the party; the bathrobe sold for 2 is 2 units at the unit price, typed (it does not follow the party).
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addOption, db, openOrdering, optionLine, seedStay, sell,
} = require('./guestOrderFixtures');

const ORDERS = '/public/v1/guest/orders';
const QUOTE = '/public/v1/guest/orders/quote';
const LINEN = addOption({ id: 811, title: 'Linge de toilette', priceType: 'per_person', price: 8, autoOptionType: 'bathroom_linen' });
const ROBE = addOption({ id: 812, title: 'Peignoir', priceType: 'per_stay', price: 5, autoOptionType: 'bathrobe' });
db.prepare('UPDATE options SET countsAsBathrobe = 1 WHERE id = ?').run(ROBE);
[LINEN, ROBE].forEach((id) => sell('option', id, { maxQuantity: 20 }));

async function order(lines, party = 5) {
  const stay = seedStay({ propertyId: 1, adults: party });
  const ctx = await openOrdering(stay, {});
  try {
    const quoted = await ctx.call('POST', QUOTE, { lines });
    const placed = await ctx.call('POST', ORDERS, { lines, payment: 'note' });
    return { stay, quoted, placed };
  } finally {
    await ctx.close();
  }
}

test('bath linen sold by count: 3 of a party of 5 is billed for 3 persons, never 3 × 5', async () => {
  const { stay, quoted, placed } = await order([{ kind: 'option', id: LINEN, quantity: 3 }]);
  assert.equal(quoted.status, 200, JSON.stringify(quoted.body));
  assert.equal(quoted.body.data.total, 24);
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  const line = optionLine(stay, LINEN);
  assert.equal(line.cardPersons, 3);
  assert.equal(line.billedUnits, 3);
  assert.equal(line.totalPrice, 24);
});

test('the bathrobe sold by count: 2 units at the unit price, typed', async () => {
  const { stay, quoted, placed } = await order([{ kind: 'option', id: ROBE, quantity: 2 }]);
  assert.equal(quoted.body.data.total, 10);
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  const line = optionLine(stay, ROBE);
  assert.equal(line.quantity, 2);
  assert.equal(line.totalPrice, 10);
  assert.equal(line.countFollowsParty, 0);
});
