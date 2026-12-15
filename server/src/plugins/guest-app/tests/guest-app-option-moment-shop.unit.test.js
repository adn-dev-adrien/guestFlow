// specs/options/option-day-evening-prices.md rule 10 bis — « Mon bain »: the shop of a session lists an option priced by moment at the price of the session's slot (the guest knows it,
// the engine answers it), never at the lowest price flagged « dès » unless the session cannot be read; the same words in the order's quote.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startBath } = require('./bathSessionFixtures');
const { fromPriceLabel, priceLabel } = require('../orderLabels');

// The planche (option 11) is priced by moment: listed from 12 €, 26 € at this session's moment (the fake offer answers it, as the engine does through `bookingId`).
const suggestions = () => [
  { articleRef: 'option:10', label: 'Bière locale', unitCents: 600, max: 6 },
  { articleRef: 'option:11', label: 'Planche apéro', unitCents: 1200, fromPrice: true, max: 4 },
];
const itemsOf = async (ctx) => (await ctx.call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items);

test('the words of a « dès » price, in French and in English', () => {
  assert.equal(fromPriceLabel(12, 'fr'), `dès ${priceLabel(12, 'fr')}`);
  assert.equal(fromPriceLabel(12, 'en'), `from ${priceLabel(12, 'en')}`);
});

test('a session whose slot is known lists the option at the engine\'s price for that slot, with no « dès »', async () => {
  const ctx = await startBath({ api: { suggestions } });
  try {
    ctx.state.cents = { 'option:11': 2600 };
    await ctx.open();
    const items = await itemsOf(ctx);
    const planche = items.find((item) => item.id === 11);
    assert.deepEqual([planche.price, planche.priceLabel, planche.fromPrice], [26, priceLabel(26, 'fr'), undefined]);
    const beer = items.find((item) => item.id === 10);
    assert.deepEqual([beer.price, beer.fromPrice], [6, undefined], 'an option priced the usual way is untouched');
  } finally {
    await ctx.close();
  }
});

test('the quote of a cart reads the same unit price as the list', async () => {
  const ctx = await startBath({ api: { suggestions } });
  try {
    ctx.state.cents = { 'option:11': 2600 };
    await ctx.open();
    const quote = (await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: [{ kind: 'option', id: 11, quantity: 2 }] })).body.data;
    assert.deepEqual([quote.lines[0].unitPrice, quote.lines[0].total], [26, 52]);
  } finally {
    await ctx.close();
  }
});
