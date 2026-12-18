const test = require('node:test');
const assert = require('node:assert/strict');

const { createTariffRecipeModel } = require('../model');
const { validateRecipe } = require('../store');
const { runTariffRecipeHorizonPass } = require('../horizon');
const { testDb } = require('../../../tests/testDb');

// specs/pricing/tariff-recipes.md §3.2 rule 12 — the horizon pass extends only when a year is missing,
// journals exactly one pending alert per generated year, and is idempotent on a second run.

function createDb() {
  const db = testDb({ plugins: ['tariff-recipes'] });
  return db;
}

const RECIPE = validateRecipe({
  id: 'r1', version: '1.0.0', label: 'Recette', horizonYears: 2,
  seasons: [{ key: 'low', label: 'Basse', rank: 1, color: '#111', pricePerNight: 100 }],
  calendar: { baseSeason: 'low', periods: [], modifiers: [] },
  closures: [],
}).recipe;

function setup({ recipe = RECIPE, withProperty = true } = {}) {
  const db = createDb();
  if (withProperty) {
    db.prepare("INSERT INTO properties (id, name, tariffRecipeId, tariffRecipeVersion) VALUES (1, 'Lodge', 'r1', '1.0.0')").run();
  }
  const store = { getRecipe: (id) => (id === recipe.id ? recipe : null) };
  const model = createTariffRecipeModel(db, store);
  return { db, store, model, deps: { model, store, database: db } };
}

test('missing horizon → apply + exactly one pending alert; second run is a no-op', () => {
  const { db, model, deps } = setup();
  runTariffRecipeHorizonPass('test', deps);
  assert.equal(model.coveredUntilYear(1), new Date().getFullYear() + 1);
  assert.equal(model.listPendingRuns().length, 1);
  assert.equal(model.listPendingRuns()[0].generatedYear, new Date().getFullYear() + 1);

  runTariffRecipeHorizonPass('test', deps);
  assert.equal(model.listPendingRuns().length, 1); // pending guard + covered horizon → nothing new
  db.close();
});

test('after the alert is dismissed and the horizon is covered, nothing new is written', () => {
  const { db, model, deps } = setup();
  runTariffRecipeHorizonPass('test', deps);
  model.dismissRun(model.listPendingRuns()[0].id);
  const rulesBefore = db.prepare('SELECT dateRanges FROM pricing_rules WHERE propertyId = 1').get().dateRanges;
  runTariffRecipeHorizonPass('test', deps);
  assert.equal(model.listPendingRuns().length, 0);
  assert.equal(db.prepare('SELECT dateRanges FROM pricing_rules WHERE propertyId = 1').get().dateRanges, rulesBefore);
  db.close();
});

test('a property without a recipe is never touched', () => {
  const { db, model, deps } = setup({ withProperty: false });
  db.prepare("INSERT INTO properties (id, name) VALUES (2, 'Gite')").run();
  runTariffRecipeHorizonPass('test', deps);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pricing_rules').get().n, 0);
  assert.equal(model.listPendingRuns().length, 0);
  db.close();
});

test('a vanished recipe raises one blocking alert instead of writing', () => {
  const { db, model } = setup();
  const emptyStore = { getRecipe: () => null };
  const missingModel = createTariffRecipeModel(db, emptyStore);
  runTariffRecipeHorizonPass('test', { model: missingModel, store: emptyStore, database: db });
  const runs = missingModel.listPendingRuns();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].blocking, 1);
  assert.ok(runs[0].note.includes('Recette introuvable'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pricing_rules').get().n, 0);
  void model;
  db.close();
});
