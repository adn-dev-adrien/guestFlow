// Persistence + validation of the `pdfLanguage` column on devis rows.
// See specs/devis/devis-english-language.md §3 rule 1 + §4.3, and rule 12 — the devis row alone decides the
// language of its PDF (an update that omits `pdfLanguage` preserves it).
//
// Schema mirrors `tests/devis-model-create.unit.test.js` (same pricing tables the engine reads),
// extended with the new `pdfLanguage` column.

const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, insertRow, settings, property, client } = require('./testDb');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 30 });
  db.generateDevisNumber = () => 'D-LANG-001';
  property(db, { id: 1, name: 'Villa A' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  client(db, { id: 1, firstName: 'Jane', lastName: 'Smith' });
  return { model: devisModel.buildModel(db), db };
}

const BASE = { propertyId: 1, clientId: 1, startDate: inDays(-116), endDate: inDays(-113), adults: 2 };

const PDF_LANG_OF = (db, id) => db.prepare('SELECT pdfLanguage FROM reservations WHERE id = ?').get(id).pdfLanguage;

test('create: defaults pdfLanguage to "fr" when not provided', () => {
  const { model, db } = freshModel();
  const r = model.create({ ...BASE });
  assert.equal(r.status, 201);
  assert.equal(PDF_LANG_OF(db, r.data.id), 'fr');
});

test('create: accepts pdfLanguage = "en"', () => {
  const { model, db } = freshModel();
  const r = model.create({ ...BASE, pdfLanguage: 'en' });
  assert.equal(PDF_LANG_OF(db, r.data.id), 'en');
});

test('create: silently coerces unknown language to "fr" (no junk persisted)', () => {
  const { model, db } = freshModel();
  const r = model.create({ ...BASE, pdfLanguage: 'de' });
  assert.equal(PDF_LANG_OF(db, r.data.id), 'fr');
});

test('create: lower-cases mixed-case input', () => {
  const { model, db } = freshModel();
  const r = model.create({ ...BASE, pdfLanguage: 'EN' });
  assert.equal(PDF_LANG_OF(db, r.data.id), 'en');
});

test('update: missing pdfLanguage in payload PRESERVES the existing value', () => {
  const { model, db } = freshModel();
  const created = model.create({ ...BASE, pdfLanguage: 'en' });
  model.update(created.data.id, { ...BASE, adults: 3 }); // no pdfLanguage in payload
  assert.equal(PDF_LANG_OF(db, created.data.id), 'en');
});

test('update: explicit "fr" switches back', () => {
  const { model, db } = freshModel();
  const created = model.create({ ...BASE, pdfLanguage: 'en' });
  model.update(created.data.id, { ...BASE, pdfLanguage: 'fr' });
  assert.equal(PDF_LANG_OF(db, created.data.id), 'fr');
});

test('update: invalid value silently keeps existing — no reset to fr', () => {
  const { model, db } = freshModel();
  const created = model.create({ ...BASE, pdfLanguage: 'en' });
  model.update(created.data.id, { ...BASE, pdfLanguage: 'xx' });
  assert.equal(PDF_LANG_OF(db, created.data.id), 'en');
});

test('findById: surfaces pdfLanguage on the returned row', () => {
  const { model } = freshModel();
  const created = model.create({ ...BASE, pdfLanguage: 'en' });
  assert.equal(model.findById(created.data.id).pdfLanguage, 'en');
});

test('findById: surfaces option.titleEn + resource.nameEn so the PDF can read them', () => {
  // Since specs/site/translation-catalogue.md the English comes from the catalogue, not from a column on
  // the row. The field keeps its name so the PDF renderer is untouched — this test proves the source
  // changed and the contract did not.
  const { model, db } = freshModel();
  db.prepare(`INSERT INTO options (id, title, priceType, price)
              VALUES (2, 'Petit déjeuner', 'per_person_per_night', 0)`).run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 2)').run();
  db.prepare("INSERT INTO resources (id, name, priceType, price) VALUES (1, 'Lit bébé', 'per_stay', 0)").run();
  for (const [key, kind, source, en] of [
    ['option:2:title', 'option.title', 'Petit déjeuner', 'Breakfast'],
    ['resource:1:name', 'resource.name', 'Lit bébé', 'Baby bed'],
  ]) {
    db.prepare('INSERT INTO translation_entries (entryKey, kind, sourceId, sourceText, seenAt) VALUES (?, ?, 1, ?, ?)')
      .run(key, kind, source, inDays(-39));
    db.prepare('INSERT INTO translation_values (entryKey, lang, text, sourceAtTime) VALUES (?, ?, ?, ?)')
      .run(key, 'en', en, source);
  }
  db.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price) VALUES (1, 1, 0)').run();

  const created = model.create({
    ...BASE,
    pdfLanguage: 'en',
    selectedOptions: [{ optionId: 2, quantity: 1 }],
    selectedResources: [{ resourceId: 1, quantity: 1 }],
  });
  const full = model.findById(created.data.id);
  const breakfast = (full.options || []).find((o) => o.optionId === 2);
  const babyBed   = (full.resources || []).find((r) => r.resourceId === 1);
  assert.ok(breakfast, 'breakfast option present');
  assert.equal(breakfast.titleEn, 'Breakfast', 'titleEn surfaced on the enriched devis');
  assert.ok(babyBed, 'baby bed resource present');
  assert.equal(babyBed.nameEn, 'Baby bed', 'nameEn surfaced on the enriched devis');
});
