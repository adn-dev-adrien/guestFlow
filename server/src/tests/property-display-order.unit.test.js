// specs/settings/property-display-order.md — one display order of the logements.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { PROPERTY_ORDER_SQL, saveOrder, validateOrder, seedFromAlphabeticalOrder, ORDER_CHANGED } = require('../domains/catalogue/utils/propertyOrder');
const propertiesModelModule = require('../domains/catalogue/models/propertiesModel');
const { freshDb } = require('./guestEmailSequenceFixtures');

const namesOf = (db) => db.prepare(`SELECT name FROM properties ${PROPERTY_ORDER_SQL}`).all().map((r) => r.name);
const idOf = (db, name) => db.prepare('SELECT id FROM properties WHERE name = ?').get(name).id;

async function setup(list = ['A', 'B', 'C']) {
  const db = freshDb();
  const model = propertiesModelModule.buildModel(db);
  for (const name of list) await model.create({ name });
  return { db, model };
}

test('rule 2 — the migration seeds the alphabetical order, case-insensitive, ties by id', () => {
  const legacy = new Database(':memory:');
  legacy.exec('CREATE TABLE properties (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
  for (const n of ['zeta', 'Alpha', 'beta', 'Alpha']) legacy.prepare('INSERT INTO properties (name) VALUES (?)').run(n);
  legacy.exec('ALTER TABLE properties ADD COLUMN sortOrder INTEGER NOT NULL DEFAULT 0');
  seedFromAlphabeticalOrder(legacy);
  const rows = legacy.prepare('SELECT id, name, sortOrder FROM properties ORDER BY sortOrder').all();
  assert.deepEqual(rows.map((r) => r.sortOrder), [0, 1, 2, 3]);
  assert.deepEqual(rows.map((r) => r.name), ['Alpha', 'Alpha', 'beta', 'zeta']);
  assert.deepEqual(rows.slice(0, 2).map((r) => r.id), [2, 4]);
});

test('the base schema carries the column', () => {
  const db = freshDb();
  assert.ok(db.prepare('PRAGMA table_info(properties)').all().some((c) => c.name === 'sortOrder'));
});

test('rule 3 — a new property is appended last, whatever its name', async () => {
  const { db, model } = await setup(['Zèbre', 'Abeille']);
  assert.deepEqual(namesOf(db), ['Zèbre', 'Abeille']);
  assert.deepEqual(model.list().map((p) => p.name), ['Zèbre', 'Abeille']);
});

test('rule 6 — validateOrder refuses a missing, duplicate, unknown or non-list ids', () => {
  const known = [1, 2, 3];
  assert.deepEqual(validateOrder([3, 1, 2], known), { ids: [3, 1, 2] });
  for (const bad of [[1, 2], [1, 2, 2], [1, 2, 4], [1, 2, 3, 3], 'x', null, [1, 2, 'a']]) {
    const r = validateOrder(bad, known);
    assert.equal(r.status, 400);
    assert.equal(r.error, ORDER_CHANGED);
  }
});

test('rule 6 — saveOrder writes 0..n-1 and list() follows it; a refused list writes nothing', async () => {
  const { db, model } = await setup();
  const [a, b, c] = ['A', 'B', 'C'].map((n) => idOf(db, n));
  assert.equal(saveOrder(db, [a, b]).status, 400);
  assert.deepEqual(namesOf(db), ['A', 'B', 'C']);
  const ok = saveOrder(db, [c, a, b]);
  assert.deepEqual(ok.data.properties.map((p) => p.name), ['C', 'A', 'B']);
  assert.deepEqual(db.prepare('SELECT sortOrder FROM properties ORDER BY sortOrder').all().map((r) => r.sortOrder), [0, 1, 2]);
  assert.deepEqual(model.list().map((p) => p.name), ['C', 'A', 'B']);
  assert.deepEqual(model.listEmailHooks().map((p) => p.name), ['C', 'A', 'B']);
});

test('rule 4 — deleting a property leaves a gap, the order holds and a new one still goes last', async () => {
  const { db, model } = await setup();
  db.prepare('DELETE FROM properties WHERE name = ?').run('B');
  assert.deepEqual(namesOf(db), ['A', 'C']);
  await model.create({ name: 'D' });
  assert.deepEqual(namesOf(db), ['A', 'C', 'D']);
});

test('rule 1 — every display reader of the core ends with the shared fragment', () => {
  const root = path.join(__dirname, '..');
  const readers = [
    'domains/emails/models/emailTextsModel.js', 'domains/finance/models/financeDashboardModel.js', 'domains/pricing/models/touristTaxReportModel.js', 'domains/finance/models/financeModel.js',
    'domains/catalogue/models/propertiesModel.js', 'domains/settings/controllers/onboardingController.js', 'domains/emails/controllers/emailTextsController.js',
    'domains/emails/controllers/emailReadinessController.js', 'domains/settings/controllers/termsController.js', 'domains/catalogue/models/lodgingInstancesModel.js',
  ];
  for (const file of readers) assert.ok(fs.readFileSync(path.join(root, file), 'utf8').includes('PROPERTY_ORDER_SQL'), file);
});
