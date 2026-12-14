// specs/linen/bathrobe-stay-option.md §10 (M5) — a line that sends `persons` is « taken » once: the quantity of the engine line is 1 whatever the connector sent (a stepper raised before
// the quote announced the count). A connector that sends no `persons` keeps today's figure.
const test = require('node:test');
const assert = require('node:assert/strict');
const { engineOptionLine } = require('../domains/catalogue/utils/siteOptionLines');

const LINEN = { id: 1, autoOptionType: 'bathroom_linen', countsAsBathrobe: 0, priceType: 'per_person' };
const ROBE = { id: 2, autoOptionType: 'bathrobe', countsAsBathrobe: 1 };

test('bath linen with persons is one line of quantity 1, whatever the quantity sent', () => {
  assert.deepEqual(engineOptionLine({ optionId: 1, quantity: 3, persons: 2 }, LINEN), { optionId: 1, quantity: 1, cardPersons: 2 });
  assert.deepEqual(engineOptionLine({ optionId: 1, quantity: 1, persons: 2 }, LINEN), { optionId: 1, quantity: 1, cardPersons: 2 });
});

test('a connector that sends no persons keeps its quantity', () => {
  assert.deepEqual(engineOptionLine({ optionId: 1, quantity: 3 }, LINEN), { optionId: 1, quantity: 3 });
});

test('the bathrobe never reads the quantity; any other option is unchanged', () => {
  assert.deepEqual(engineOptionLine({ optionId: 2, quantity: 3, persons: 2 }, ROBE), { optionId: 2, quantity: 2 });
  assert.deepEqual(engineOptionLine({ optionId: 2, quantity: 3 }, ROBE), { optionId: 2, countFollowsParty: 1 });
  assert.deepEqual(engineOptionLine({ optionId: 9, quantity: 3, persons: 2 }, { id: 9 }), { optionId: 9, quantity: 3 });
});
