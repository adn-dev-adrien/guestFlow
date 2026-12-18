// specs/options/option-categories.md §3 rules 1, 3, 6 — the category round-trip through optionsModel.

const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, property } = require('./testDb');

const optionsModel = require('../domains/catalogue/models/optionsModel');

function freshModel() {
  const db = testDb();
  [1, 2].forEach((id) => property(db, { id }));
  return { db, model: optionsModel.buildModel(db) };
}

test('create stores the category and get/list return it', () => {
  const { model } = freshModel();
  const { id } = model.create({ title: 'Champagne 75cl', priceType: 'per_stay', price: 40, category: 'Boissons' });
  assert.equal(model.get(id).category, 'Boissons');
  assert.equal(model.list()[0].category, 'Boissons');
});

test('an omitted category defaults to ungrouped', () => {
  const { model } = freshModel();
  const { id } = model.create({ title: 'Ménage', priceType: 'per_stay', price: 80 });
  assert.equal(model.get(id).category, '');
});

test('a whitespace-only category is stored as ungrouped', () => {
  const { model } = freshModel();
  const { id } = model.create({ title: 'Ménage', priceType: 'per_stay', price: 80, category: '   ' });
  assert.equal(model.get(id).category, '');
});

test('padded labels are trimmed so they land in the same group', () => {
  const { model } = freshModel();
  const a = model.create({ title: 'Mad Max', priceType: 'per_stay', price: 7.5, category: ' Boissons ' });
  const b = model.create({ title: 'Biscanna', priceType: 'per_stay', price: 7.5, category: 'Boissons' });
  assert.equal(model.get(a.id).category, 'Boissons');
  assert.equal(model.get(b.id).category, 'Boissons');
});

test('update changes the category, including clearing it back to ungrouped', () => {
  const { model } = freshModel();
  const { id } = model.create({ title: 'Balade nocturne', priceType: 'per_stay', price: 65, category: 'Animations' });
  model.update(id, { title: 'Balade nocturne', priceType: 'per_stay', price: 65, category: 'Restauration' });
  assert.equal(model.get(id).category, 'Restauration');
  model.update(id, { title: 'Balade nocturne', priceType: 'per_stay', price: 65, category: '' });
  assert.equal(model.get(id).category, '');
});

test('an update that omits the category PRESERVES it', () => {
  // Guards against the class of bug that bit autoOptionType in 2026-07: a caller that predates the
  // field (SAS upsell path, older client) must not silently un-group an option.
  const { model } = freshModel();
  const { id } = model.create({ title: 'Champagne 75cl', priceType: 'per_stay', price: 40, category: 'Boissons' });
  model.update(id, { title: 'Champagne 75cl', priceType: 'per_stay', price: 42 });
  assert.equal(model.get(id).category, 'Boissons');
  assert.equal(Number(model.get(id).price), 42);
});

test('list orders ungrouped options first, then categories alphabetically', () => {
  const { model } = freshModel();
  model.create({ title: 'Champagne', priceType: 'per_stay', price: 40, category: 'Boissons' });
  model.create({ title: 'Planche S', priceType: 'per_stay', price: 17, category: 'Restauration' });
  model.create({ title: 'Ménage', priceType: 'per_stay', price: 80 });
  model.create({ title: 'Balade', priceType: 'per_stay', price: 65, category: 'Animations' });
  assert.deepEqual(model.list().map((o) => o.title), ['Ménage', 'Balade', 'Champagne', 'Planche s']);
});

test('listForProperty exposes the category for the public/fiche payloads', () => {
  const { model } = freshModel();
  model.create({ title: 'Champagne', priceType: 'per_stay', price: 40, category: 'Boissons', propertyIds: [1] });
  const rows = model.listForProperty(1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].category, 'Boissons');
});

test('alwaysVisible round-trips and defaults to off', () => {
  const { model } = freshModel();
  const plain = model.create({ title: 'Champagne', priceType: 'per_stay', price: 40, category: 'Boissons' });
  assert.equal(Number(model.get(plain.id).alwaysVisible), 0);

  const pinned = model.create({ title: 'Petit déjeuner', priceType: 'per_person', price: 12, category: 'Restauration', alwaysVisible: true });
  assert.equal(Number(model.get(pinned.id).alwaysVisible), 1);

  model.update(pinned.id, { title: 'Petit déjeuner', priceType: 'per_person', price: 12, alwaysVisible: false });
  assert.equal(Number(model.get(pinned.id).alwaysVisible), 0);
});

test('an update that omits alwaysVisible PRESERVES it', () => {
  // Same guard as `category`: a caller unaware of the field must not silently unpin an option.
  const { model } = freshModel();
  const { id } = model.create({ title: 'Petit déjeuner', priceType: 'per_person', price: 12, category: 'Restauration', alwaysVisible: true });
  model.update(id, { title: 'Petit déjeuner', priceType: 'per_person', price: 14 });
  assert.equal(Number(model.get(id).alwaysVisible), 1);
});
