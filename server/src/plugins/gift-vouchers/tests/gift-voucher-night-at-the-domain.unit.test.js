// specs/gift-vouchers/gift-voucher-night-at-the-domain.md rules 3, 4 and 8 — each priced idea carries its lodging, its nights and one « from » price
// (the lowest season amount kept); the lodging campaign carries the lowest of its ideas, null with none. Additions only: the per-season amounts stay.
const test = require('node:test');
const assert = require('node:assert/strict');

const { priceIdea } = require('../ideas');
const fx = require('./giftVoucherFixtures');

const BOUNDS = { minAmountCents: 2000, maxAmountCents: 200000 };
const TODAY = '2026-11-15'; // date-literal-ok: the suite runs on its own clock, never the real today
const estiva = { label: "L'Estiva", propertyId: 2, nights: 1, guests: 2 };
const granja = { label: 'La Granja', propertyId: 3, nights: 2, guests: 2 };

const nightsOf = ({ startDate, endDate }) => Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86400000);

/** A quote by property: price per stay, the same season label all year, a minimum stay (breached below it). */
function quoteOf(table) {
  return ({ propertyId, startDate, endDate }) => {
    const rule = table[propertyId];
    const nights = nightsOf({ startDate, endDate });
    return {
      totalStayPrice: rule.price(startDate, nights),
      nightlyBreakdown: Array.from({ length: nights }, () => ({ seasonLabel: rule.season || 'Standard' })),
      unpricedNights: [],
      minNightsBreached: nights < (rule.minNights || 1),
    };
  };
}

test('rule 3: fromCents is the lowest of the season amounts kept, which stay in the payload', async () => {
  const quote = ({ startDate }) => {
    const month = Number(startDate.slice(5, 7));
    const [label, price] = [7, 8].includes(month) ? ['Haute', 400] : ['Basse', 185 + (Number(startDate.slice(8, 10)) % 3)];
    return { totalStayPrice: price, nightlyBreakdown: [{ seasonLabel: label }], unpricedNights: [] };
  };
  const priced = await priceIdea(estiva, { quote, today: TODAY, bounds: BOUNDS });
  assert.deepEqual(priced, {
    label: "L'Estiva",
    propertyId: 2,
    nights: 1,
    amounts: [{ label: 'Basse', amountCents: 18500 }, { label: 'Haute', amountCents: 40000 }],
    fromCents: 18500,
  });
});

test('rule 3: a season below the campaign minimum is not kept, so it never becomes the from price', async () => {
  const quote = ({ startDate }) => {
    const cheap = Number(startDate.slice(5, 7)) === 1;
    return { totalStayPrice: cheap ? 15 : 220, nightlyBreakdown: [{ seasonLabel: cheap ? 'Creuse' : 'Basse' }], unpricedNights: [] };
  };
  const priced = await priceIdea(estiva, { quote, today: TODAY, bounds: BOUNDS });
  assert.deepEqual(priced.amounts, [{ label: 'Basse', amountCents: 22000 }]);
  assert.equal(priced.fromCents, 22000);
});

test('rule 3: an idea whose only amounts are out of bounds is dropped', async () => {
  const dear = () => ({ totalStayPrice: 2500, nightlyBreakdown: [{ seasonLabel: 'Haute' }], unpricedNights: [] });
  assert.equal(await priceIdea(estiva, { quote: dear, today: TODAY, bounds: BOUNDS }), null);
});

test('rule 4: a 1-night idea on a property with a 2-night minimum is dropped, never rounded up', async () => {
  const quote = quoteOf({ 3: { price: () => 321.5, minNights: 2 } });
  assert.equal(await priceIdea({ ...granja, nights: 1 }, { quote, today: TODAY, bounds: BOUNDS }), null);
  const priced = await priceIdea(granja, { quote, today: TODAY, bounds: BOUNDS });
  assert.equal(priced.nights, 2);
  assert.equal(priced.propertyId, 3);
  assert.equal(priced.fromCents, 32150);
});

test('rule 8: the lodging campaign carries the lowest fromCents of its ideas', () => {
  const quote = quoteOf({ 2: { price: () => 185 }, 3: { price: () => 321.5, minNights: 2 } });
  const fixture = fx.buildApi(undefined, { settings: { ideas: JSON.stringify([granja, estiva]) }, deps: { quote } });
  return fixture.api.offerService.offer().then((offer) => {
    const lodging = offer.campaigns.find((c) => c.kind === 'lodging');
    assert.deepEqual(lodging.ideas.map((i) => [i.label, i.fromCents]), [['La Granja', 32150], ["L'Estiva", 18500]]);
    assert.equal(lodging.fromCents, 18500);
  });
});

test('rule 8: with no priced idea the campaign fromCents is null', async () => {
  const none = await fx.buildApi(undefined, {}).api.offerService.offer();
  assert.equal(none.campaigns.find((c) => c.kind === 'lodging').fromCents, null);
  const unpriceable = quoteOf({ 3: { price: () => 300, minNights: 2 } });
  const dropped = await fx.buildApi(undefined, { settings: { ideas: JSON.stringify([{ ...granja, nights: 1 }]) }, deps: { quote: unpriceable } }).api.offerService.offer();
  assert.equal(dropped.campaigns.find((c) => c.kind === 'lodging').fromCents, null);
});
