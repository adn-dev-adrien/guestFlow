// specs/pricing/pricing-components.md §3 rule 48 — the ports prepare each SQL statement once per database handle, on first use:
// a quote reads the same few statements for every article, and preparing them per call cost more than the reading.
const test = require('node:test');
const assert = require('node:assert/strict');
const settingsProvider = require('../domains/reservations/ports/settingsProvider');
const catalogueProvider = require('../domains/reservations/ports/catalogueProvider');
const { testDb, insertRow, property } = require('./testDb');

function counted() {
  const db = testDb();
  property(db, { id: 1, maxGuests: 4 });
  for (const [id, title, price] of [[1, 'A', 10], [2, 'B', 20]]) {
    insertRow(db, 'options', { id, title, price });
    insertRow(db, 'property_options', { optionId: id, propertyId: 1 });
  }
  insertRow(db, 'resources', { id: 1, name: 'R', price: 5 });
  const prepared = [];
  const original = db.prepare.bind(db);
  db.prepare = (sql) => { prepared.push(sql); return original(sql); };
  return { db, prepared };
}

test('rule 48 — the catalogue and the settings provider prepare a statement once per handle, however many calls', () => {
  const { db, prepared } = counted();
  const first = catalogueProvider.getApplicableOptions(db, 1);
  const afterFirst = prepared.length;
  for (let i = 0; i < 20; i += 1) catalogueProvider.getApplicableOptions(db, 1);
  catalogueProvider.getApplicableResources(db, 1);
  const afterResources = prepared.length;
  for (let i = 0; i < 20; i += 1) catalogueProvider.getApplicableResources(db, 1);
  assert.equal(prepared.length, afterResources, 'no statement is prepared again');
  assert.ok(afterFirst > 0 && afterResources >= afterFirst);
  assert.equal(new Set(prepared).size, prepared.length, 'each statement text is prepared once');
  assert.deepEqual(catalogueProvider.getApplicableOptions(db, 1).map((o) => [o.id, o.price, o.freeUnits]), first.map((o) => [o.id, o.price, o.freeUnits]));
});

test('rule 48 — the statements belong to their handle: a second database prepares its own', () => {
  const one = counted();
  const two = counted();
  catalogueProvider.getApplicableOptions(one.db, 1);
  catalogueProvider.getApplicableOptions(two.db, 1);
  assert.equal(two.prepared.length, one.prepared.length);
});

test('rule 48 — a statement the schema cannot prepare is not kept: the layer says nothing, then answers once the table exists', () => {
  const db = testDb();
  insertRow(db, 'options', { id: 1, title: 'A', price: 7 });
  const ddl = (names) => db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => '?').join(', ')})`).pluck().all(...names);
  const tables = ['property_option_prices', 'properties'];
  const saved = ddl(tables);
  tables.forEach((t) => db.exec(`DROP TABLE ${t}`));
  const provider = settingsProvider.create(db);
  const scope = { propertyId: 1, articleRef: { kind: 'option', id: 1 } };
  assert.equal(provider.for('articles', scope).price, 7);
  saved.reverse().forEach((sql) => db.exec(sql));
  property(db, { id: 1, maxGuests: 5 });
  insertRow(db, 'property_option_prices', { optionId: 1, propertyId: 1, price: 3, freeUnits: 2 });
  const after = provider.for('articles', scope);
  assert.deepEqual([after.price, after.freeUnits, after.maxGuests], [3, 2, 5]);
});
