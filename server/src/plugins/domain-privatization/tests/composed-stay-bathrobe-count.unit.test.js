// specs/linen/bathrobe-stay-option.md §10 (M6) + specs/reservations/multi-property-stays.md rule 15 — on a composed stay each property's bathrobe line counts the adults and
// teens placed THERE and is bounded by THAT property's capacity, never the whole stay's party or the lead's capacity. A single-property stay is unchanged.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./composedStayFixture');

  const ROBE = 20;
  const seeded = () => {
    const db = fx.seed();
    fx.addOption(db, { id: ROBE, title: 'Peignoir', priceType: 'per_stay', stayWide: 0, extra: { countsAsBathrobe: 1, autoOptionType: 'bathrobe' }, prices: { [fx.GRANJA]: [5], [fx.AVENTURA]: [5] } });
    fx.register(db);
    return db;
  };
  const lineOf = (quote, propertyId) => quote.optionLines.find((l) => l.optionId === ROBE && l.propertyId === propertyId);
  const compositionOf = (granja, aventura) => ({
    plugin: fx.ID,
    mode: 'multi',
    properties: [{ propertyId: fx.GRANJA, occupied: true, ...granja }, { propertyId: fx.AVENTURA, occupied: true, ...aventura }],
    extraBeds: [],
  });
  const quoteOf = (db, composition, lines, party) => fx.quoteOf(db, composition, { ...party, selectedOptions: lines });

  test.afterEach(fx.unregister);

  test('an untouched count on each property is the adults placed there, not the whole stay\'s', () => {
    const db = seeded();
    const quote = quoteOf(db, compositionOf({ adults: 4, children: 1 }, { adults: 2, children: 1 }), [
      { optionId: ROBE, quantity: 1, propertyId: fx.GRANJA, countFollowsParty: 1 },
      { optionId: ROBE, quantity: 1, propertyId: fx.AVENTURA, countFollowsParty: 1 },
    ], { adults: 6, children: 2 });
    assert.deepEqual([lineOf(quote, fx.GRANJA).quantity, lineOf(quote, fx.GRANJA).countDefault], [4, 4]);
    assert.deepEqual([lineOf(quote, fx.AVENTURA).quantity, lineOf(quote, fx.AVENTURA).countDefault], [2, 2]);
  });

  test('a typed count is bounded by the property\'s own people and capacity', () => {
    const db = seeded();
    const quote = quoteOf(db, compositionOf({ adults: 3, children: 1 }, { adults: 2, children: 0 }), [
      { optionId: ROBE, quantity: 9, propertyId: fx.GRANJA, countFollowsParty: 0 },
      { optionId: ROBE, quantity: 9, propertyId: fx.AVENTURA, countFollowsParty: 0 },
    ], { adults: 5, children: 1 });
    assert.equal(lineOf(quote, fx.GRANJA).quantity, 6, 'La Granja holds 6');
    assert.equal(lineOf(quote, fx.AVENTURA).quantity, 4, 'Aventura holds 4, however many people the whole stay has');
    assert.equal(lineOf(quote, fx.AVENTURA).countMax, 4);
  });

  test('the price follows the property\'s own count', () => {
    const db = seeded();
    const quote = quoteOf(db, compositionOf({ adults: 4 }, { adults: 1 }), [
      { optionId: ROBE, quantity: 1, propertyId: fx.GRANJA, countFollowsParty: 1 },
      { optionId: ROBE, quantity: 1, propertyId: fx.AVENTURA, countFollowsParty: 1 },
    ], { adults: 5, children: 0 });
    assert.deepEqual([lineOf(quote, fx.GRANJA).totalPrice, lineOf(quote, fx.AVENTURA).totalPrice], [20, 5]);
  });
}
