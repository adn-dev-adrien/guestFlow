// specs/options/option-pin-per-property.md rules 1, 2, 6 — « Toujours visible » belongs to the option × property link.

const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, property } = require('./testDb');
const optionsModel = require('../domains/catalogue/models/optionsModel');
const { groupOptionsByCategory } = require('../domains/catalogue/utils/optionGrouping');
const readViews = require('../db/readViews');
const migration = require('../migrations/optionPinPerPropertyMigration');

function fresh() {
  const db = testDb();
  [1, 2].forEach((id) => property(db, { id }));
  return { db, model: optionsModel.buildModel(db) };
}
const BREAKFAST = { title: 'Petit déjeuner', priceType: 'per_person', price: 12, category: 'Restauration', propertyIds: [1, 2] };
const flagOf = (db, optionId, propertyId) => Number(db.prepare('SELECT alwaysVisible FROM property_options WHERE optionId = ? AND propertyId = ?').get(optionId, propertyId).alwaysVisible);

test('create and update store the pin on the chosen properties only, and drop ids that are not proposed', () => {
  const { model } = fresh();
  const { id } = model.create({ ...BREAKFAST, propertyIds: [1], pinnedPropertyIds: [1, 2] });
  assert.deepEqual(model.get(id).pinnedPropertyIds, [1]);
  assert.equal('alwaysVisible' in model.get(id), false);
  model.update(id, { ...BREAKFAST, pinnedPropertyIds: [2] });
  assert.deepEqual(model.get(id).pinnedPropertyIds, [2]);
  assert.deepEqual(model.list().find((o) => o.id === id).pinnedPropertyIds, [2]);
});

test('an update that omits pinnedPropertyIds keeps the stored pins', () => {
  const { model } = fresh();
  const { id } = model.create({ ...BREAKFAST, pinnedPropertyIds: [2] });
  model.update(id, { ...BREAKFAST, price: 14 });
  assert.deepEqual(model.get(id).pinnedPropertyIds, [2]);
});

test('listForProperty returns alwaysVisible on the pinned property and not on the other', () => {
  const { model } = fresh();
  model.create({ ...BREAKFAST, pinnedPropertyIds: [2] });
  assert.equal(Number(model.listForProperty(2)[0].alwaysVisible), 1);
  assert.equal(Number(model.listForProperty(1)[0].alwaysVisible), 0);
});

test('the grouping pins the option on its property only', () => {
  const { model } = fresh();
  model.create({ ...BREAKFAST, pinnedPropertyIds: [2] });
  const pinnedOn = (pid) => groupOptionsByCategory(model.listForProperty(pid)).groups[0].pinned.length;
  assert.equal(pinnedOn(2), 1);
  assert.equal(pinnedOn(1), 0);
});

test('the stored options.alwaysVisible column is no longer read', () => {
  const { db, model } = fresh();
  const { id } = model.create(BREAKFAST);
  db.prepare('UPDATE options SET alwaysVisible = 1 WHERE id = ?').run(id);
  assert.equal(Number(model.listForProperty(1)[0].alwaysVisible), 0);
  assert.deepEqual(model.get(id).pinnedPropertyIds, []);
});

test('the migration copies the option flag onto every link, once', () => {
  const { db, model } = fresh();
  const { id } = model.create(BREAKFAST);
  const other = model.create({ ...BREAKFAST, title: 'Planche' }).id;
  db.prepare('UPDATE options SET alwaysVisible = 1 WHERE id = ?').run(id);
  readViews.dropReadViews(db); // what bootstrap does before the migrations
  db.exec('ALTER TABLE property_options DROP COLUMN alwaysVisible');
  assert.equal(migration.run(db), 2);
  readViews.createReadViews(db);
  assert.deepEqual([flagOf(db, id, 1), flagOf(db, id, 2), flagOf(db, other, 1)], [1, 1, 0]);
  // A later boot never re-pins what the operator turned off.
  db.prepare('UPDATE property_options SET alwaysVisible = 0 WHERE optionId = ? AND propertyId = 1').run(id);
  assert.equal(migration.run(db), 0);
  assert.equal(flagOf(db, id, 1), 0);
});

test('rewriting a property\'s option list keeps the pins of the options still linked', () => {
  const { db, model } = fresh();
  const { id } = model.create({ ...BREAKFAST, pinnedPropertyIds: [2] });
  require('../domains/catalogue/models/propertiesModel').buildModel(db).setOptions(2, [id]);
  assert.equal(flagOf(db, id, 2), 1);
});

test('pinnedPropertyIds that is not an array of positive ids is refused on the field', () => {
  const { validateOptionPayload } = require('../domains/catalogue/utils/optionValidation');
  for (const bad of [5, '1', [0], [true], ['x']]) {
    const problems = validateOptionPayload({ ...BREAKFAST, pinnedPropertyIds: bad });
    const details = Array.isArray(problems) ? problems : (problems?.details || []);
    assert.ok(details.some((d) => d.field === 'pinnedPropertyIds'), `refused: ${JSON.stringify(bad)}`);
  }
  const ok = validateOptionPayload({ ...BREAKFAST, pinnedPropertyIds: [1, '2'] });
  const okDetails = Array.isArray(ok) ? ok : (ok?.details || []);
  assert.equal(okDetails.some((d) => d.field === 'pinnedPropertyIds'), false);
});
