// specs/site/site-outside-resource-booking.md rule 46 — each priced add-on carries its catalogue category and `alwaysVisible`, and `groupsOf` lists the groups ready to draw:
// the ungrouped ones first, then each category where its first article sits, articles in the list's order.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { createAddOnPricing, groupsOf } = require('../domains/payments/utils/addOnPricing');

const insert = (table, row) => {
  const keys = Object.keys(row);
  return Number(db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((k) => `@${k}`).join(', ')})`).run(row).lastInsertRowid);
};
const option = (over) => insert('options', {
  title: 'Option', price: 5, priceType: 'per_stay', vatClass: 'catering', sellableExternally: 1, ...over,
});
const resource = insert('resources', { name: 'Bain', quantity: 1, price: 25, priceType: 'per_hour', sellableExternally: 1 });

const entry = (articleRef, category = '', alwaysVisible = false) => ({ articleRef, category, alwaysVisible });

test('groupsOf — the ungrouped group first, then each category at the place of its first article, articles in the list order', () => {
  const groups = groupsOf([entry('a', 'Boissons'), entry('b'), entry('c', 'Restauration'), entry('d', 'Boissons'), entry('e')]);
  assert.deepEqual(groups, [
    { category: '', articleRefs: ['b', 'e'] },
    { category: 'Boissons', articleRefs: ['a', 'd'] },
    { category: 'Restauration', articleRefs: ['c'] },
  ]);
});

test('groupsOf — the group of "" is omitted when empty, and an empty list has no group', () => {
  assert.deepEqual(groupsOf([entry('a', 'Boissons')]), [{ category: 'Boissons', articleRefs: ['a'] }]);
  assert.deepEqual(groupsOf([]), []);
});

test('priced — an option carries its trimmed category and never a pin (option-pin-per-property rule 5, the stored flag is ignored), a resource article and a blank category have none', () => {
  const drink = option({ title: 'Jus', category: '  Boissons ', alwaysVisible: 1 });
  const plain = option({ title: 'Plateau', category: '   ' });
  const priced = createAddOnPricing({ engine: { quote: () => ({ status: 200, refusals: [], document: { lines: [{ totalCents: 500 }] } }) } }).priced([
    { articleRef: `option:${drink}`, label: 'Jus', maxQty: 2 },
    { articleRef: `option:${plain}`, label: 'Plateau', maxQty: 1 },
    { articleRef: `resource:${resource}`, label: 'Bain', maxQty: 1 },
  ]);
  assert.deepEqual(priced.map((e) => [e.category, e.alwaysVisible]), [['Boissons', false], ['', false], ['', false]]);
  assert.deepEqual(groupsOf(priced), [
    { category: '', articleRefs: [`option:${plain}`, `resource:${resource}`] },
    { category: 'Boissons', articleRefs: [`option:${drink}`] },
  ]);
});
