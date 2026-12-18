// specs/design-system/ui-review-2026-10-19-operations.md rules 20 and 21 — « prolonger » an expired quote: only an
// open one, announced before it is done with the very figures the save will write, never a converted
// quote; the list says which quotes are stale.
const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { isDevisExtendable } = require('../domains/pricing/utils/devisValidity');
const { devisListRow } = require('../domains/devis/utils/devisListRow');
const { testDb, insertRow, settings, property, client } = require('./testDb');

function freshModel() {
  const db = testDb();
  // directDepositEnabled and depositEnabled: a column the old harness lacked reads as ON, the real default is not.
  settings(db, { quoteValidityDays: 15, directDepositEnabled: 1 });
  property(db, { id: 1, name: 'Maison test', depositPercent: 0, depositEnabled: 1, balanceDaysBefore: 30 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  db.generateDevisNumber = () => 'D-TEST-002';
  return { model: devisModel.buildModel(db), db };
}

const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const STAY = { propertyId: 1, clientId: 1, startDate: plusDays(90), endDate: plusDays(93), adults: 2, platform: 'direct' };

function expiredQuote(status = 'sent') {
  const { model, db } = freshModel();
  const id = model.create(STAY).data.id;
  db.prepare("UPDATE reservations SET validUntil = ?, createdAt = ?, devisStatus = ? WHERE id = ?")
    .run(plusDays(-11), `${plusDays(-26)} 10:00:00`, status, id);
  return { model, db, id };
}

test('rule 20 — only an expired quote still open is extendable', () => {
  const today = plusDays(0);
  assert.equal(isDevisExtendable({ devisStatus: 'sent', validUntil: plusDays(-1) }, today), true);
  assert.equal(isDevisExtendable({ devisStatus: 'draft', validUntil: plusDays(-1) }, today), true);
  assert.equal(isDevisExtendable({ devisStatus: 'converted', validUntil: plusDays(-1) }, today), false);
  assert.equal(isDevisExtendable({ devisStatus: 'accepted', validUntil: plusDays(-1) }, today), false);
  assert.equal(isDevisExtendable({ devisStatus: 'sent', validUntil: plusDays(3) }, today), false);
  const { model, id } = expiredQuote('converted');
  assert.equal(model.findById(id).extendable, false);
  assert.equal(expiredQuote('sent').model.findById(expiredQuote('sent').id).extendable, true);
});

test('rule 20 — a converted quote is neither previewed, extended nor saved: its row is untouched', () => {
  const { model, db, id } = expiredQuote('converted');
  const before = db.prepare('SELECT validUntil, finalPrice, balanceDueDate FROM reservations WHERE id = ?').get(id);
  assert.equal(model.previewExtension(id).status, 409);
  assert.equal(model.extend(id).status, 409);
  const saved = model.update(id, STAY);
  assert.equal(saved.status, 409);
  assert.equal(saved.code, 'DEVIS_CONVERTED');
  assert.deepEqual(db.prepare('SELECT validUntil, finalPrice, balanceDueDate FROM reservations WHERE id = ?').get(id), before);
});

test('rule 20 — the preview announces the new price and schedule, writes nothing, and the extension writes exactly them', () => {
  const { model, db, id } = expiredQuote('sent');
  // Tariffs went up since the quote was issued.
  db.prepare('UPDATE pricing_rules SET pricePerNight = 150 WHERE id = 1').run();
  const before = db.prepare('SELECT validUntil, finalPrice FROM reservations WHERE id = ?').get(id);
  const preview = model.previewExtension(id);
  assert.equal(preview.ok, true);
  const { current, next, validUntil } = preview.data;
  assert.equal(current.totalTtc, 360);
  assert.equal(next.totalTtc, 450);
  assert.ok(validUntil >= plusDays(0));
  assert.deepEqual(next.schedule.map((l) => l.label), ['Paiement intégral']);
  assert.deepEqual(db.prepare('SELECT validUntil, finalPrice FROM reservations WHERE id = ?').get(id), before, 'a preview writes nothing');

  const extended = model.extend(id);
  assert.equal(extended.ok, true);
  const row = db.prepare('SELECT validUntil, finalPrice, touristTaxTotal, balanceAmount, balanceDueDate FROM reservations WHERE id = ?').get(id);
  assert.equal(row.validUntil, validUntil);
  assert.equal(row.finalPrice + row.touristTaxTotal, next.totalTtc);
  assert.equal(row.balanceAmount, next.schedule[0].amount);
  assert.equal(row.balanceDueDate, next.schedule[0].dueDate);
  assert.equal(extended.data.expired, false);
  assert.equal(extended.data.extendable, false);
});

test('rule 20 — a quote still valid is not extendable (409)', () => {
  const { model } = freshModel();
  const id = model.create(STAY).data.id;
  assert.equal(model.previewExtension(id).status, 409);
});

test('rule 21 — a list row says whether its quote is stale; a converted one never is', () => {
  const today = plusDays(0);
  const stale = devisListRow({ devisStatus: 'sent', validUntil: plusDays(-2), finalPrice: 0 }, today);
  assert.equal(stale.expired, true);
  assert.equal(stale.extendable, true);
  const converted = devisListRow({ devisStatus: 'converted', validUntil: plusDays(-2), finalPrice: 0 }, today);
  assert.equal(converted.expired, false);
  assert.equal(converted.extendable, false);
  const valid = devisListRow({ devisStatus: 'sent', validUntil: plusDays(5), finalPrice: 0 }, today);
  assert.equal(valid.expired, false);
});
