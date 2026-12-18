const test = require('node:test');
const assert = require('node:assert/strict');

const propertiesModel = require('../domains/catalogue/models/propertiesModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, insertRow, option } = require('./testDb');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);


function freshModel() {
  const db = testDb();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gite'), (2, 'Tente')").run();
  return { db, model: propertiesModel.buildModel(db) };
}

const range = (startDate, endDate) => [{ startDate, endDate }];

test('addPricingRule inserts a rule and rejects an overlapping one (400)', () => {
  const { model } = freshModel();
  const first = model.addPricingRule(1, { label: 'Été', pricePerNight: 120, dateRanges: range(inDays(-125), inDays(-95)) });
  assert.ok(first.data.id);

  const overlap = model.addPricingRule(1, { label: 'Haute', pricePerNight: 150, dateRanges: range(inDays(-111), inDays(-80)) });
  assert.equal(overlap.status, 400);
  assert.ok(overlap.conflictingRule);
  assert.equal(overlap.conflictingRule.label, 'Été');
});

test('addPricingRule allows a non-overlapping range', () => {
  const { model } = freshModel();
  model.addPricingRule(1, { label: 'Été', pricePerNight: 120, dateRanges: range(inDays(-125), inDays(-95)) });
  const ok = model.addPricingRule(1, { label: 'Automne', pricePerNight: 90, dateRanges: range(inDays(-63), inDays(-34)) });
  assert.ok(ok.data.id);
});

test('applyPricingTo copies seasons to an empty target', () => {
  const { db, model } = freshModel();
  model.addPricingRule(1, { label: 'Été', pricePerNight: 120, dateRanges: range(inDays(-125), inDays(-95)) });
  const result = model.applyPricingTo(1, { targetPropertyId: 2 });
  assert.equal(result.data.copiedRules, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM pricing_rules WHERE propertyId = 2').get().c, 1);
});

test('applyPricingTo returns 409 PRICING_OVERLAP when target conflicts (no replace)', () => {
  const { model } = freshModel();
  model.addPricingRule(1, { label: 'Été', pricePerNight: 120, dateRanges: range(inDays(-125), inDays(-95)) });
  model.addPricingRule(2, { label: 'Cible', pricePerNight: 100, dateRanges: range(inDays(-116), inDays(-106)) });
  const result = model.applyPricingTo(1, { targetPropertyId: 2 });
  assert.equal(result.status, 409);
  assert.equal(result.code, 'PRICING_OVERLAP');
});

test('applyPricingTo with replaceExisting wipes + copies', () => {
  const { db, model } = freshModel();
  model.addPricingRule(1, { label: 'Été', pricePerNight: 120, dateRanges: range(inDays(-125), inDays(-95)) });
  model.addPricingRule(2, { label: 'Cible', pricePerNight: 100, dateRanges: range(inDays(-116), inDays(-106)) });
  const result = model.applyPricingTo(1, { targetPropertyId: 2, replaceExisting: true });
  assert.equal(result.data.copiedRules, 1);
  const targetRules = db.prepare('SELECT label FROM pricing_rules WHERE propertyId = 2').all();
  assert.equal(targetRules.length, 1);
  assert.equal(targetRules[0].label, 'Été');
});

test('applyPricingTo validates source/target', () => {
  const { model } = freshModel();
  assert.equal(model.applyPricingTo(1, {}).status, 400); // no target
  assert.equal(model.applyPricingTo(1, { targetPropertyId: 1 }).status, 400); // same
  assert.equal(model.applyPricingTo(1, { targetPropertyId: 99 }).status, 404); // unknown target
});

test('getByIdWithDetails returns enriched payload; setOptions links options', () => {
  const { db, model } = freshModel();
  model.addPricingRule(1, { label: 'Été', pricePerNight: 120, dateRanges: range(inDays(-125), inDays(-95)) });
  insertRow(db, 'documents', { propertyId: 1, type: 'other', name: 'Guide', filePath: '/uploads/g.pdf' });
  option(db, { id: 7 });
  option(db, { id: 9 });
  model.setOptions(1, [7, 9]);

  const detail = model.getByIdWithDetails(1);
  assert.equal(detail.id, 1);
  assert.equal(detail.pricingRules.length, 1);
  assert.ok(Array.isArray(detail.pricingRules[0].dateRanges));
  assert.equal(detail.documents.length, 1);
  assert.deepEqual(detail.optionIds.sort(), [7, 9]);
  assert.deepEqual(detail.icalSources, []);
  assert.equal(model.getByIdWithDetails(999), null);
});

test('getByIdWithDetails exposes collectsTouristTax + touristTaxRemittedByPlatform on each iCal source', () => {
  const { db, model } = freshModel();
  db.prepare(`
    INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, isActive, collectsTouristTax, touristTaxRemittedByPlatform)
    VALUES
      (1, 'Airbnb', 'http://example.test/a.ics', 'airbnb', 'Airbnb', 1, 1, 1),
      (1, 'Expedia', 'http://example.test/e.ics', 'expedia', 'Expedia', 1, 1, 0),
      (1, 'Gîtes de France', 'http://example.test/g.ics', 'gitedefrance', 'Gîtes de France', 1, 0, 0)
  `).run();

  const detail = model.getByIdWithDetails(1);
  assert.equal(detail.icalSources.length, 3);
  const byKey = Object.fromEntries(detail.icalSources.map((s) => [s.platformKey, s]));
  assert.equal(byKey.airbnb.collectsTouristTax, 1);
  assert.equal(byKey.airbnb.touristTaxRemittedByPlatform, 1);   // platform collects + remits to commune
  assert.equal(byKey.expedia.touristTaxRemittedByPlatform, 0);  // platform collects, reverses to us (case 1)
  assert.equal(byKey.gitedefrance.collectsTouristTax, 0);
  assert.equal(byKey.gitedefrance.touristTaxRemittedByPlatform, 0); // we collect at arrival
});

// ---- nameArticle normalization (specs/emails/email-automation.md §3 rule 13) ----

test('normalizeNameArticle keeps the four canonical values and falls back to "au"', () => {
  const { normalizeNameArticle } = propertiesModel.__test;
  assert.equal(normalizeNameArticle('au'), 'au');
  assert.equal(normalizeNameArticle('à la'), 'à la');
  assert.equal(normalizeNameArticle("à l'"), "à l'");
  assert.equal(normalizeNameArticle('aux'), 'aux');
  // Off-list / blank / undefined → safe default.
  assert.equal(normalizeNameArticle('LE'), 'au');
  assert.equal(normalizeNameArticle(''), 'au');
  assert.equal(normalizeNameArticle(undefined), 'au');
  assert.equal(normalizeNameArticle('  à la  '), 'à la'); // trimmed
});
