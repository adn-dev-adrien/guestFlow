// specs/linen/bathrobe-stay-option.md §10 (LOW b) — the « Peignoir » switch also refuses an article that shows a planning card, and a partial save that moves a flagged
// article to another price type or onto the planning.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateOptionPayload } = require('../domains/catalogue/utils/optionValidation');

const stored = { id: 1, title: 'Peignoir', priceType: 'per_stay', autoOptionType: 'bathrobe', countsAsBathrobe: 1, showsPlanningCard: 0 };
const base = { title: 'Peignoir', priceType: 'per_stay', price: 5, propertyIds: [] };
const fields = (details) => details.filter((d) => d.field === 'countsAsBathrobe').map((d) => d.message);

test('turning the switch on for an article that shows a planning card is refused', () => {
  const details = validateOptionPayload({ ...base, countsAsBathrobe: true, showsPlanningCard: true }, {});
  assert.deepEqual(fields(details), ['Le peignoir ne s’affiche pas sur le planning.']);
  assert.deepEqual(fields(validateOptionPayload({ ...base, countsAsBathrobe: true }, { stored: { showsPlanningCard: 1 } })), ['Le peignoir ne s’affiche pas sur le planning.']);
});

test('a partial save that moves a flagged article to another price type or onto the planning is refused', () => {
  assert.deepEqual(fields(validateOptionPayload({ ...base, priceType: 'per_person' }, { stored })), ['Le peignoir se vend à l’unité : prix par séjour.']);
  assert.deepEqual(fields(validateOptionPayload({ ...base, showsPlanningCard: true }, { stored })), ['Le peignoir ne s’affiche pas sur le planning.']);
});

test('a partial save that leaves the price type and the planning alone is fine, and so is an article that is not the bathrobe', () => {
  assert.deepEqual(fields(validateOptionPayload({ title: 'Peignoir', price: 6, propertyIds: [] }, { stored })), []);
  assert.deepEqual(fields(validateOptionPayload({ ...base, priceType: 'per_person' }, { stored: { ...stored, countsAsBathrobe: 0 } })), []);
});
