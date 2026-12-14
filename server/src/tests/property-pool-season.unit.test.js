// specs/emails/guest-email-texts-made-simple.md rule 34 — the pool season belongs to the property that has
// the pool, set on its Séjour tab, not in the instance's email settings.

const test = require('node:test');
const assert = require('node:assert/strict');

const { validatePropertyInput } = require('../domains/catalogue/utils/propertyValidation');
const { freshDb } = require('./guestEmailSequenceFixtures');
const propertiesModelModule = require('../domains/catalogue/models/propertiesModel');
const settingsResponse = require('../domains/settings/utils/settingsResponse');

test('rule 34: both dates or none, each a real day of the year', () => {
  assert.deepEqual(validatePropertyInput({ poolSeasonStart: '06-15', poolSeasonEnd: '08-31' }), {});
  assert.deepEqual(validatePropertyInput({ poolSeasonStart: '', poolSeasonEnd: '' }), {});
  assert.equal(validatePropertyInput({ poolSeasonStart: '06-15', poolSeasonEnd: '' }).poolSeasonEnd, 'Les deux dates.');
  assert.ok(validatePropertyInput({ poolSeasonStart: '13-40', poolSeasonEnd: '08-31' }).poolSeasonStart);
});

test('rule 34: the property page saves it; the email settings no longer carry it', async () => {
  const db = freshDb();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Le Gîte')").run();
  await propertiesModelModule.buildModel(db).update(1, { name: 'Le Gîte', poolSeasonStart: '07-01', poolSeasonEnd: '08-31' });
  assert.deepEqual({ ...db.prepare('SELECT poolSeasonStart, poolSeasonEnd FROM properties WHERE id = 1').get() }, { poolSeasonStart: '07-01', poolSeasonEnd: '08-31' });
  const shaped = settingsResponse.shapeResponse({ poolSeasonStart: '06-15', poolSeasonEnd: '08-31' });
  assert.ok(!('poolSeasonStart' in shaped.emails));
});
