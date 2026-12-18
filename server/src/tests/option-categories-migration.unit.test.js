// specs/options/option-categories.md §5.3 — the one-shot backfill of the pre-existing catalogue options.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { testDb, option } = require('./testDb');

const { runOptionCategoriesMigration, runBreakfastCategoryMigration } = require('../domains/catalogue/models/optionCategoriesMigration');

function freshDb(titles = []) {
  const db = testDb();
  for (const t of titles) {
    if (typeof t === 'string') option(db, { title: t, category: '' });
    else option(db, { title: t.title, category: t.category || '' });
  }
  return db;
}

const categoryOf = (db, title) => db.prepare('SELECT category FROM options WHERE title = ?').get(title).category;

// The real catalogue as it stands in production (ids 11-16).
const PROD_TITLES = [
  'Animation-visite animaux',
  'Animation-animaux sauvage',
  'Animation-chasse aux œufs',
  'Animation-balade nocturne',
  'Animation enfants + bain nordique',
  'Le repas des trappeurs',
];

test('the 5 animations are filed under Animations', () => {
  const db = freshDb(PROD_TITLES);
  const { animations } = runOptionCategoriesMigration(db);
  assert.equal(animations, 5);
  for (const title of PROD_TITLES.slice(0, 5)) {
    assert.equal(categoryOf(db, title), 'Animations');
  }
});

test('« Le repas des trappeurs » goes to Restauration, not Animations', () => {
  const db = freshDb(PROD_TITLES);
  const { meals } = runOptionCategoriesMigration(db);
  assert.equal(meals, 1);
  assert.equal(categoryOf(db, 'Le repas des trappeurs'), 'Restauration');
});

test('structural options are left ungrouped', () => {
  const db = freshDb(['Ménage', 'Linge de lit', 'Petit déjeuner', 'Arrivée anticipée']);
  const { animations, meals } = runOptionCategoriesMigration(db);
  assert.equal(animations, 0);
  assert.equal(meals, 0);
  assert.equal(categoryOf(db, 'Ménage'), '');
  assert.equal(categoryOf(db, 'Linge de lit'), '');
});

test('an option that already carries a category is never re-categorised', () => {
  // The operator may have moved an animation elsewhere before the migration ran; respect that.
  const db = freshDb([
    { title: 'Animation-balade nocturne', category: 'Restauration' },
    { title: 'Le repas des trappeurs', category: 'Animations' },
  ]);
  const { animations, meals } = runOptionCategoriesMigration(db);
  assert.equal(animations, 0);
  assert.equal(meals, 0);
  assert.equal(categoryOf(db, 'Animation-balade nocturne'), 'Restauration');
  assert.equal(categoryOf(db, 'Le repas des trappeurs'), 'Animations');
});

test('matching is case-insensitive and whitespace-tolerant', () => {
  const db = freshDb(['  ANIMATION-visite ANIMAUX  ', '  LE REPAS DES TRAPPEURS ']);
  const { animations, meals } = runOptionCategoriesMigration(db);
  assert.equal(animations, 1);
  assert.equal(meals, 1);
});

test('a second run touches 0 rows', () => {
  const db = freshDb(PROD_TITLES);
  runOptionCategoriesMigration(db);
  const second = runOptionCategoriesMigration(db);
  assert.equal(second.animations, 0);
  assert.equal(second.meals, 0);
});

test('unmigrated schema: no-op rather than a crash', () => {
  // legacy schema: the migration must be a no-op on an options table that has no category column yet.
  const db = new Database(':memory:');
  db.exec('CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT);');
  const result = runOptionCategoriesMigration(db);
  assert.equal(result.skipped, 'schema');
});

// ---- §5.3bis: the breakfast option joins Restauration but stays pinned ----

function breakfastDb(rows) {
  const db = testDb();
  for (const r of rows) option(db, { title: r.title, autoOptionType: r.autoOptionType || null, category: r.category || '' });
  return db;
}

test('the breakfast option moves to Restauration and is pinned', () => {
  const db = breakfastDb([
    { title: 'Petit déjeuner', autoOptionType: 'breakfast' },
    { title: 'Ménage', autoOptionType: 'cleaning' },
  ]);
  const { moved } = runBreakfastCategoryMigration(db);
  assert.equal(moved, 1);
  const pdj = db.prepare("SELECT * FROM options WHERE autoOptionType = 'breakfast'").get();
  assert.equal(pdj.category, 'Restauration');
  assert.equal(Number(pdj.alwaysVisible), 1);
  // Nothing else is touched.
  const menage = db.prepare("SELECT * FROM options WHERE autoOptionType = 'cleaning'").get();
  assert.equal(menage.category, '');
  assert.equal(Number(menage.alwaysVisible), 0);
});

test('matching is on autoOptionType, so a hand-renamed breakfast option is caught', () => {
  const db = breakfastDb([{ title: 'Petits déjeuners maison', autoOptionType: 'breakfast' }]);
  assert.equal(runBreakfastCategoryMigration(db).moved, 1);
});

test('a breakfast option already categorised by the operator is left alone', () => {
  const db = breakfastDb([{ title: 'Petit déjeuner', autoOptionType: 'breakfast', category: 'Boissons' }]);
  assert.equal(runBreakfastCategoryMigration(db).moved, 0);
  assert.equal(db.prepare('SELECT category FROM options').get().category, 'Boissons');
});

test('a second breakfast run touches 0 rows', () => {
  const db = breakfastDb([{ title: 'Petit déjeuner', autoOptionType: 'breakfast' }]);
  runBreakfastCategoryMigration(db);
  assert.equal(runBreakfastCategoryMigration(db).moved, 0);
});

test('breakfast migration on an unmigrated schema is a no-op', () => {
  // legacy schema: same, on a table that has no category column yet.
  const db = new Database(':memory:');
  db.exec('CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT);');
  assert.equal(runBreakfastCategoryMigration(db).skipped, 'schema');
});
