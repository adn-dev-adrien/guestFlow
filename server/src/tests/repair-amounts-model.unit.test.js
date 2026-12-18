const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../domains/reservations/models/repairAmountsModel');
const { testDb, insertRow } = require('./testDb');

// specs/options/extinguisher-seal-and-repair-amounts.md — operator-managed « Tarifs facturables » repair list.
// Keyed rows (repairKey) are protected; the extinguisher seal is always re-seeded on save.

function freshModel({ seed = true } = {}) {
  const db = testDb();
  if (seed) insertRow(db, 'repair_amounts', { repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 0, sortOrder: 0 });
  return buildModel(db);
}

test('list returns the seeded extinguisher row', () => {
  const model = freshModel();
  assert.deepEqual(model.list().map((r) => r.repairKey), ['extinguisher_seal']);
});

test('replaceAll persists custom rows, drops empty labels, coerces price ≥ 0', () => {
  const model = freshModel();
  const out = model.replaceAll([
    { repairKey: 'extinguisher_seal', label: 'Plomb manquant', price: 25 },
    { label: 'Vitre cassée', price: -5 },
    { label: '   ', price: 10 }, // empty label → dropped
  ]);
  // 2 supplied rows + the auto re-seeded « Utilisation » (extinguisher_use) protected row.
  assert.equal(out.length, 3);
  const byLabel = Object.fromEntries(out.map((r) => [r.label, r]));
  assert.equal(byLabel['Plomb manquant'].price, 25);
  assert.equal(byLabel['Plomb manquant'].repairKey, 'extinguisher_seal');
  assert.equal(byLabel['Vitre cassée'].price, 0); // negative → 0
  assert.equal(byLabel['Vitre cassée'].repairKey, null);
});

test('replaceAll re-seeds BOTH protected extinguisher tariffs when the payload drops them', () => {
  const model = freshModel();
  const out = model.replaceAll([{ label: 'Autre réparation', price: 5 }]);
  const keys = out.map((r) => r.repairKey).filter(Boolean).sort();
  assert.deepEqual(keys, ['extinguisher_seal', 'extinguisher_use']);
  assert.equal(out.find((r) => r.repairKey === 'extinguisher_use').label, 'Utilisation');
});

test('replaceAll re-seeds extinguisher_seal (preserving its price) when the payload drops it', () => {
  const model = freshModel();
  model.replaceAll([{ repairKey: 'extinguisher_seal', label: 'Plomb extincteur', price: 30 }]);
  const out = model.replaceAll([{ label: 'Autre réparation', price: 5 }]); // keyed row omitted
  const seal = out.find((r) => r.repairKey === 'extinguisher_seal');
  assert.ok(seal, 'extinguisher_seal is re-seeded');
  assert.equal(seal.price, 30, 'price preserved across the re-seed');
});

test('replaceAll ignores a duplicate keyed row', () => {
  const model = freshModel();
  const out = model.replaceAll([
    { repairKey: 'extinguisher_seal', label: 'A', price: 1 },
    { repairKey: 'extinguisher_seal', label: 'B', price: 2 },
  ]);
  assert.equal(out.filter((r) => r.repairKey === 'extinguisher_seal').length, 1);
});
