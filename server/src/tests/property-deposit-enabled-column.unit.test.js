// Per-property « Acompte » switch round-trip (specs/payments/property-deposit-switch.md rule 1, widening
// specs/site/public-online-deposit.md §3 rule 1). FormData sends booleans as strings, so the model must
// coerce depositEnabled to a 0/1 bit.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { shimReadViews } = require('./readViewsFixture');

const propertiesModel = require('../domains/catalogue/models/propertiesModel');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function freshModel() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(SCHEMA);
  return { db, model: propertiesModel.buildModel(db) };
}

const readBit = (db, id) => db.prepare('SELECT depositEnabled FROM properties WHERE id = ?').get(id).depositEnabled;

test('create defaults depositEnabled to 0 and stores 1 when opted in', async () => {
  const { db, model } = freshModel();
  const off = await model.create({ name: 'Sans acompte' });
  assert.equal(readBit(db, off.data ? off.data.id : off.id ?? db.prepare("SELECT id FROM properties WHERE name='Sans acompte'").get().id), 0);

  await model.create({ name: 'Avec acompte', depositEnabled: 'true' });
  assert.equal(readBit(db, db.prepare("SELECT id FROM properties WHERE name='Avec acompte'").get().id), 1);
});

test('update coerces string/boolean/number forms to a 0/1 bit', async () => {
  const { db, model } = freshModel();
  await model.create({ name: 'Gite' });
  const id = db.prepare("SELECT id FROM properties WHERE name='Gite'").get().id;

  await model.update(id, { name: 'Gite', depositEnabled: 'true' });
  assert.equal(readBit(db, id), 1);
  await model.update(id, { name: 'Gite', depositEnabled: 'false' }); // "false" is a truthy string — must become 0
  assert.equal(readBit(db, id), 0);
  await model.update(id, { name: 'Gite', depositEnabled: 1 });
  assert.equal(readBit(db, id), 1);
  // specs/settings/settings-input-guards.md rule 61 (audit R25-DB-1 sweep) — omitted keeps the stored bit.
  await model.update(id, { name: 'Gite' });
  assert.equal(readBit(db, id), 1);
  await model.update(id, { name: 'Gite', depositEnabled: false });
  await model.update(id, { name: 'Gite' });
  assert.equal(readBit(db, id), 0);
});
