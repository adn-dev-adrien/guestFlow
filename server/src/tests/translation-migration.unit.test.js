/**
 * specs/site/translation-catalogue.md §5 — the English GuestFlow ships with fills what is still empty in the catalogue, never over a
 * translation already there. (The migration that moved `options.titleEn` and `resources.nameEn` into the catalogue is pruned.)
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { applyDefaultTranslations } = require('../domains/emails/models/translationCatalogueMigration');
const translationsModel = require('../domains/emails/models/translationsModel');
const { optionKey, resourceKey } = require('../domains/emails/utils/translationCollector');
const { freshDb, addOption, addResource } = require('./translationCatalogueFixture');

const { collectSources } = require('../domains/emails/utils/translationCollector');

/** The catalogue of a fresh database after its entries were collected, with the shipped English applied. */
function collected(db) {
  const model = translationsModel.create(db);
  model.collect(collectSources(db));
  return model;
}

test('the shipped English fills what is still empty (§5)', () => {
  const db = freshDb();
  addOption(db, { id: 3, title: 'Ménage' });
  addResource(db, { id: 1, name: 'Lit bébé' });
  const model = collected(db);
  applyDefaultTranslations(model);
  const english = model.valuesFor('en');
  assert.equal(english.get(optionKey(3, 'title')), 'Cleaning');
  // The option « Lit bébé » is the supplement; the RESOURCE of the same name is the cot itself.
  assert.equal(english.get(resourceKey(1)), 'Baby bed');
});

test('applying the defaults never overwrites an existing translation', () => {
  const db = freshDb();
  addOption(db, { id: 3, title: 'Ménage' });
  const model = collected(db);
  applyDefaultTranslations(model);
  model.applyImport(model.planImport([{ entryKey: optionKey(3, 'title'), values: { en: 'Housekeeping' }, reviewAcknowledged: true, line: 2 }]));
  assert.equal(applyDefaultTranslations(model), 0);
  assert.equal(model.valuesFor('en').get(optionKey(3, 'title')), 'Housekeeping');
});
