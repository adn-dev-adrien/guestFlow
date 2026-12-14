// specs/linen/bathrobe-stay-option.md rule 1 — the « Peignoir » switch of an option: exclusive, typed by the operator,
// `autoOptionType = 'bathrobe'` follows it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { buildModel } = require('../domains/catalogue/models/optionsModel');
const { validateOptionPayload } = require('../domains/catalogue/utils/optionValidation');

function freshModel() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE options (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, description TEXT,
      priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0, optionProgressiveTiers TEXT DEFAULT '[]',
      autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0, autoPricingMode TEXT DEFAULT 'fixed', autoFullNightThreshold TEXT,
      countsAsBedLinen INTEGER DEFAULT 0, countsAsBathroomLinen INTEGER DEFAULT 0, countsAsBathrobe INTEGER NOT NULL DEFAULT 0,
      linenIncludesSingle INTEGER DEFAULT 1, linenIncludesDouble INTEGER DEFAULT 1, linenIncludesBaby INTEGER DEFAULT 1,
      towelLargePerPerson INTEGER DEFAULT 1, towelMediumPerPerson INTEGER DEFAULT 0, towelSmallPerPerson INTEGER DEFAULT 1
    );
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
  `);
  return buildModel(db);
}

const base = { title: 'Peignoir', priceType: 'per_stay', price: 5, propertyIds: [] };

test('the switch is stored and the system type follows it', () => {
  const model = freshModel();
  const { id } = model.create({ ...base, countsAsBathrobe: true });
  assert.equal(model.get(id).countsAsBathrobe, 1);
  assert.equal(model.get(id).autoOptionType, 'bathrobe');
  model.update(id, { ...base, countsAsBathrobe: false, autoOptionType: 'bathrobe' });
  assert.equal(model.get(id).countsAsBathrobe, 0);
  assert.equal(model.get(id).autoOptionType, null);
});

test('a save that does not send the switch leaves it, and the type, as stored', () => {
  const model = freshModel();
  const { id } = model.create({ ...base, countsAsBathrobe: true });
  model.update(id, { ...base, price: 6, autoOptionType: null });
  assert.equal(model.get(id).countsAsBathrobe, 1);
  assert.equal(model.get(id).autoOptionType, 'bathrobe');
});

test('an article that never carried the switch keeps its type untouched', () => {
  const model = freshModel();
  const { id } = model.create({ ...base, title: 'Ménage', autoOptionType: 'cleaning' });
  model.update(id, { ...base, title: 'Ménage', autoOptionType: 'cleaning' });
  assert.equal(model.get(id).autoOptionType, 'cleaning');
  assert.equal(model.get(id).countsAsBathrobe, 0);
});

test('a second article cannot take the switch: French refusal naming the holder', () => {
  const model = freshModel();
  const first = model.create({ ...base, countsAsBathrobe: true });
  const holder = model.bathrobeHolder(null);
  assert.equal(holder.id, first.id);
  const details = validateOptionPayload({ ...base, title: 'Robe', countsAsBathrobe: true }, { bathrobeHolder: holder });
  assert.deepEqual(details, [{ field: 'countsAsBathrobe', message: '« Peignoir » est déjà le peignoir : un seul article peut l’être.' }]);
  assert.equal(model.bathrobeHolder(first.id), null, 'the holder itself is not its own obstacle');
});

test('the switch refuses an article that reads the stay, or that already has a system role', () => {
  const perPerson = validateOptionPayload({ ...base, priceType: 'per_person', countsAsBathrobe: true });
  assert.equal(perPerson[0].message, 'Le peignoir se vend à l’unité : prix par séjour.');
  const system = validateOptionPayload({ ...base, autoOptionType: 'cleaning', countsAsBathrobe: true });
  assert.equal(system[0].message, 'Cet article a déjà un rôle système : il ne peut pas être le peignoir.');
  assert.deepEqual(validateOptionPayload({ ...base, countsAsBathrobe: true, autoOptionType: 'bathrobe' }), []);
  assert.deepEqual(validateOptionPayload({ ...base, countsAsBathrobe: false, priceType: 'per_person' }), []);
});
