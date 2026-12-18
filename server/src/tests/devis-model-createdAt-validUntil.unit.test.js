const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, settings, property, client } = require('./testDb');

const devisModel = require('../domains/devis/models/devisModel');

// Non-regression guard for the legacy bug where some devis rows ended up with
// `createdAt = ''` and `validUntil = NULL`, breaking the PDF "Date du devis" pill and
// making "Valable jusqu'au" ignore the operator's configured quoteValidityDays
// (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.1 + §3.2).

function freshModel({ quoteValidityDays = 30 } = {}) {
  const db = testDb();
  settings(db, { quoteValidityDays });
  property(db, { id: 1, name: 'Maison test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 120, minNights: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  db.generateDevisNumber = () => 'D-TEST-001';
  return { model: devisModel.buildModel(db), db };
}

// The validity window opens on the operator's day, not the UTC one (rule 23).
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { todayIso } = require('../shared/localDate');
// A stay far enough ahead that today + validity never reaches the rule 6 cap (start - 2 days).
const inDays = (n) => addDaysToIsoDate(todayIso(), n);
const { bookingDayOf } = require('../domains/settings/utils/vatRegime');

test('create persists a non-empty createdAt (rule 1, never blank)', () => {
  const { model, db } = freshModel();
  const result = model.create({
    propertyId: 1, clientId: 1, startDate: inDays(-54), endDate: inDays(-52), adults: 2,
  });
  const row = db.prepare("SELECT createdAt, length(coalesce(createdAt,'')) AS len FROM reservations WHERE id = ?").get(result.data.id);
  assert.ok(row.len > 0, 'createdAt must not be empty');
  assert.equal(bookingDayOf(row.createdAt), todayIso(), 'stored in UTC, dated on the operator\'s day');
});

test('create persists validUntil = createdAt + quoteValidityDays (rule 6)', () => {
  const { model, db } = freshModel({ quoteValidityDays: 14 });
  const result = model.create({
    propertyId: 1, clientId: 1, startDate: inDays(60), endDate: inDays(62), adults: 2,
  });
  const row = db.prepare('SELECT validUntil FROM reservations WHERE id = ?').get(result.data.id);
  const expected = inDays(14);
  assert.equal(row.validUntil, expected);
});

test('create caps validUntil at startDate - 2 days (rule 6 cap)', () => {
  // quoteValidityDays = 90 but startDate is in 5 days → cap forces validUntil = start - 2.
  const { model, db } = freshModel({ quoteValidityDays: 90 });
  const startDate = inDays(5);
  const endDate = inDays(7);
  const result = model.create({ propertyId: 1, clientId: 1, startDate, endDate, adults: 2 });
  const row = db.prepare('SELECT validUntil FROM reservations WHERE id = ?').get(result.data.id);
  const expectedCap = inDays(3); // start - 2
  assert.equal(row.validUntil, expectedCap);
});

test('update fills missing validUntil on a legacy row (rule 7)', () => {
  const { model, db } = freshModel({ quoteValidityDays: 21 });
  const created = model.create({
    propertyId: 1, clientId: 1, startDate: inDays(90), endDate: inDays(92), adults: 2,
  });
  // Simulate a legacy row whose validUntil column was never set.
  db.prepare('UPDATE reservations SET validUntil = NULL WHERE id = ?').run(created.data.id);

  model.update(created.data.id, {
    propertyId: 1, clientId: 1, startDate: inDays(90), endDate: inDays(92), adults: 2,
  });
  const row = db.prepare('SELECT validUntil FROM reservations WHERE id = ?').get(created.data.id);
  // The update path recomputes from existing.createdAt + quoteValidityDays.
  const createdAt = db.prepare('SELECT createdAt FROM reservations WHERE id = ?').get(created.data.id).createdAt;
  const expected = addDaysToIsoDate(bookingDayOf(createdAt), 21);
  assert.equal(row.validUntil, expected);
});

test('update preserves an explicit payload validUntil', () => {
  const { model, db } = freshModel();
  const created = model.create({
    propertyId: 1, clientId: 1, startDate: inDays(-54), endDate: inDays(-52), adults: 2,
  });
  model.update(created.data.id, {
    propertyId: 1, clientId: 1, startDate: inDays(-54), endDate: inDays(-52), adults: 2,
    validUntil: inDays(-64),
  });
  const row = db.prepare('SELECT validUntil FROM reservations WHERE id = ?').get(created.data.id);
  assert.equal(row.validUntil, inDays(-64));
});

test('convertFromReservation persists createdAt + validUntil on the new devis row', () => {
  const { model, db } = freshModel({ quoteValidityDays: 30 });
  const startDate = inDays(60);
  const endDate = inDays(62);
  const insert = db.prepare(`
    INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, totalPrice, finalPrice, touristTaxRate, touristTaxTotal)
    VALUES ('reservation', 1, 1, ?, ?, 2, 240, 240, 0, 0)
  `).run(startDate, endDate);
  const reservationId = Number(insert.lastInsertRowid);

  const result = model.convertFromReservation(reservationId);
  const row = db.prepare('SELECT createdAt, validUntil FROM reservations WHERE id = ?').get(result.data.id);
  assert.ok(row.createdAt && row.createdAt.length > 0);
  assert.equal(bookingDayOf(row.createdAt), todayIso(), 'stored in UTC, dated on the operator\'s day');
  const expected = inDays(30);
  assert.equal(row.validUntil, expected);
});
