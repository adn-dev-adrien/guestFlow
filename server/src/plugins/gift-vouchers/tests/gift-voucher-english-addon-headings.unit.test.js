// specs/site/site-english-version.md rule 60 — add-on headings of the voucher answers follow the page language.
const test = require('node:test');
const assert = require('node:assert/strict');
const texts = require('../publicTextsEn');

const names = { category: (fr) => (fr === 'Boissons' ? 'Drinks' : fr), optionTitle: (id, fr) => fr, resourceName: (id, fr) => fr };
const data = { addOns: [{ articleRef: 'option:1', category: 'Boissons' }, { articleRef: 'option:2', category: '' }], addOnGroups: [{ category: 'Boissons', articleRefs: ['option:1'] }, { category: '', articleRefs: ['option:2'] }] };

test('rule 60 — list and groups read in English, empty category untouched', () => {
  const en = texts.localize(data, 'en', { names });
  assert.deepEqual(en.addOns.map((a) => a.category), ['Drinks', '']);
  assert.deepEqual(en.addOnGroups.map((g) => g.category), ['Drinks', '']);
});

test('rule 60 — French unchanged', () => {
  assert.deepEqual(texts.localize(data, 'fr', { names }), data);
});
