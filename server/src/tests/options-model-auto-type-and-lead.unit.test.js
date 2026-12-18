const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb } = require('./testDb');

const optionsModel = require('../domains/catalogue/models/optionsModel');

// specs/sas/sas-breakfast-bread-and-push.md rule 7 (notify lead) + the autoOptionType preservation
// regression found during its verification: the Options edit form never sends `autoOptionType`,
// and update() used to blindly write `payload.autoOptionType || null` — one save of the breakfast
// option stripped its type, killing the planning card / SAS step / push.

function freshModel() {
  const db = testDb();
  return { db, model: optionsModel.buildModel(db) };
}

test('update WITHOUT autoOptionType preserves the stored system type (breakfast survives a form save)', () => {
  const { db, model } = freshModel();
  const { id } = model.create({ title: 'Petit déjeuner', priceType: 'per_person', price: 9, autoOptionType: 'breakfast' });
  assert.equal(db.prepare('SELECT autoOptionType FROM options WHERE id = ?').get(id).autoOptionType, 'breakfast');

  // The Options edit form payload carries no autoOptionType key.
  model.update(id, { title: 'Petit déjeuner', priceType: 'per_person', price: 10 });
  assert.equal(db.prepare('SELECT autoOptionType FROM options WHERE id = ?').get(id).autoOptionType, 'breakfast');
});

test('update WITH an explicit empty autoOptionType still clears it (deliberate change stays possible)', () => {
  const { db, model } = freshModel();
  const { id } = model.create({ title: 'Ménage', autoOptionType: 'cleaning' });
  model.update(id, { title: 'Ménage', autoOptionType: null });
  assert.equal(db.prepare('SELECT autoOptionType FROM options WHERE id = ?').get(id).autoOptionType, null);
});

test('breakfastNotifyLeadMinutes persists on create/update, clamped to [0, 240], invalid → 30', () => {
  const { db, model } = freshModel();
  const lead = (id) => db.prepare('SELECT breakfastNotifyLeadMinutes AS l FROM options WHERE id = ?').get(id).l;

  const { id } = model.create({ title: 'Petit déjeuner', autoOptionType: 'breakfast', breakfastNotifyLeadMinutes: 45 });
  assert.equal(lead(id), 45);

  model.update(id, { title: 'Petit déjeuner', breakfastNotifyLeadMinutes: 999 });
  assert.equal(lead(id), 240);
  model.update(id, { title: 'Petit déjeuner', breakfastNotifyLeadMinutes: -5 });
  assert.equal(lead(id), 0);
  model.update(id, { title: 'Petit déjeuner', breakfastNotifyLeadMinutes: 'abc' });
  assert.equal(lead(id), 30);
  // Absent key → untouched.
  model.update(id, { title: 'Petit déjeuner' });
  assert.equal(lead(id), 30);
});
