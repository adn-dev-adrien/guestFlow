const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, settings, property, client } = require('./testDb');

// specs/payments/deposit-blocks-the-dates.md rule 17 and specs/devis/devis-pdf-and-tourist-tax-fixes.md rules 21-22 —
// a devis re-issued by a save owes its single payment on its NEW validity date (the fiche said
// « À payer avant : 08/10 » while the PDF said 02/11); a devis printed after its validity says
// « (expiré) » — amended 2026-10-19: never on the guest's document (specs/design-system/ui-review-2026-10-19-operations.md
// rule 20); the HT column of the PDF holds the line total (mega review #5, m2 and m3).
const devisModel = require('../domains/devis/models/devisModel');
const { FR, EN } = require('../domains/devis/utils/devisPdfLabels');

function freshModel() {
  const db = testDb();
  settings(db, { quoteValidityDays: 15 });
  property(db, { id: 1, name: 'Maison test', depositPercent: 0, balanceDaysBefore: 30 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  db.generateDevisNumber = () => 'D-TEST-002';
  return { model: devisModel.buildModel(db), db };
}

const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

test('rule 17 — saving an expired devis re-issues it and its single payment follows the new validity', () => {
  const { model, db } = freshModel();
  const stay = { propertyId: 1, clientId: 1, startDate: plusDays(90), endDate: plusDays(93), adults: 2, platform: 'direct' };
  const created = model.create(stay);
  const id = created.data.id;
  db.prepare("UPDATE reservations SET validUntil = ?, balanceDueDate = ?, createdAt = ? WHERE id = ?")
    .run(plusDays(-11), plusDays(-10), `${plusDays(-26)} 10:00:00`, id);
  model.update(id, stay);
  const row = db.prepare('SELECT validUntil, depositAmount, balanceDueDate FROM reservations WHERE id = ?').get(id);
  assert.ok(row.validUntil >= plusDays(0), 'a new validity window from today');
  assert.equal(Number(row.depositAmount || 0), 0);
  assert.equal(row.balanceDueDate, row.validUntil, 'the fiche and the PDF read the same date');
});

// specs/devis/devis-pdf-and-tourist-tax-fixes.md rule 21 — amended 2026-10-19: the expiry is no longer printed.
test('rule 21 — the expiry is no longer printed: the labels carry no « (expiré) » suffix', () => {
  assert.equal(FR.expiredSuffix, undefined);
  assert.equal(EN.expiredSuffix, undefined);
});

// specs/devis/devis-pdf-and-tourist-tax-fixes.md rule 22
test('rule 22 — the HT column is named for what it holds: the line total', () => {
  assert.equal(FR.colUnitPriceHt, 'Total HT');
  assert.equal(EN.colUnitPriceHt, 'Total excl. VAT');
});
