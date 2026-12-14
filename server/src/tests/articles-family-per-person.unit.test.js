// specs/pricing/pricing-components.md §3 rules 47 and 57 — article family `perPerson`: one price per person served
const test = require('node:test');
const assert = require('node:assert/strict');
const { family } = require('../domains/pricing/utils/pricing/articles/families/perPerson');
const {
  STAY, optionRow, article, priceWith, NO_VAT_KEYS, taggedShape,
} = require('./articlesFixtures');

test('rule 47 — the family declares its contract: id, config schema, validate, price, describe', () => {
  assert.equal(family.id, 'perPerson');
  assert.ok(Array.isArray(family.configSchema) && family.configSchema.every((entry) => entry.key && entry.validate));
  for (const member of ['validate', 'price', 'describe']) assert.equal(typeof family[member], 'function');
});

test('rule 47 — validate refuses a quantity that is not a count', () => {
  const instance = article(optionRow({ priceType: 'per_person' }));
  for (const quantity of [-1, NaN, 'x', undefined]) {
    assert.deepEqual(family.validate(instance.config, { quantity }, STAY).map((r) => r.code), ['INVALID_QUANTITY'], String(quantity));
  }
  assert.deepEqual(family.validate(instance.config, { quantity: 0 }, STAY), []);
});

test('rule 47 — price is deterministic and emits a tagged amount without any VAT', () => {
  const first = priceWith(family, optionRow({ priceType: 'per_person' }), { quantity: 1 });
  const second = priceWith(family, optionRow({ priceType: 'per_person' }), { quantity: 1 });
  assert.deepEqual(first, second);
  assert.equal(first.amounts.length, 1);
  const [amount] = first.amounts;
  assert.equal(taggedShape(amount), 'amountCents,customerContext,docKey,source,vatClass');
  assert.equal(amount.vatClass, 'options');
  assert.equal(amount.customerContext, 'hosted');
  assert.deepEqual(amount.source, { kind: 'line', ref: 'option:7' });
  NO_VAT_KEYS.forEach((key) => assert.equal(key in amount, false, key));
  assert.equal(amount.amountCents, 2600);
});

test('rule 47 — describe prints the label and the detail of the quoted line', () => {
  const instance = article(optionRow({ priceType: 'per_person' }));
  const priced = priceWith(family, optionRow({ priceType: 'per_person' }), { quantity: 1 });
  const described = family.describe(instance.config, { ...priced, freeUnits: 0, offered: false });
  assert.equal(described.label, 'Petit déjeuner');
  assert.match(described.detail, /^4 × 6,50 €$/);
});


test('rule 47 — perPerson: the party, or the typed covers within the capacity', () => {
  const row = optionRow({ priceType: 'per_person' });
  const followed = priceWith(family, row, { quantity: 1 });
  assert.deepEqual([followed.billedUnits, followed.typed.cardPersons, followed.typed.servedPersons], [4, null, 4]);
  const typed = priceWith(family, row, { quantity: 1, cardPersons: 2 });
  assert.deepEqual([typed.billedUnits, typed.typed.cardPersons], [2, 2]);
  assert.equal(priceWith(family, row, { quantity: 1, cardPersons: 40 }).billedUnits, 6);
});

test('rule 47 — perPerson: untyped follows the party', () => {
  assert.equal(priceWith(family, optionRow({ priceType: 'per_person' }), { quantity: 2, untyped: true }).billedUnits, 8);
});

test('rule 47 — perPerson: validate needs the party of the stay', () => {
  const instance = article(optionRow({ priceType: 'per_person' }));
  assert.deepEqual(family.validate(instance.config, { quantity: 1 }, { nights: 2 }).map((r) => r.code), ['STAY_PERSONS_MISSING']);
});
