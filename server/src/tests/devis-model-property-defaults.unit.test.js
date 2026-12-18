const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, property, client, option } = require('./testDb');

const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

// Non-regression guard for the bug where property option defaults (typically the
// per-property `Linge de lit` / `Linge de toilette` linen options) were silently
// dropped from new devis. The server now enforces the merge regardless of what the
// client ships (specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.3).

function freshModel() {
  const db = testDb();
  db.generateDevisNumber = () => 'D-TEST-001';
  property(db, { id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  option(db, { id: 10, title: 'Linge de lit', priceType: 'per_stay', price: 25 });
  option(db, { id: 11, title: 'Linge de toilette', priceType: 'per_stay', price: 15 });
  option(db, { id: 12, title: 'Petit dej', priceType: 'per_stay', price: 10 });
  // specs/options/option-property-scope.md: options apply only where explicitly linked — link all to Gite.
  for (const optionId of [10, 11, 12]) insertRow(db, 'property_options', { propertyId: 1, optionId });
  return { model: devisModel.buildModel(db), db };
}

const BASE = { propertyId: 1, clientId: 1, startDate: inDays(-85), endDate: inDays(-83), adults: 2 };

test('create merges every property default option not present in the payload', () => {
  const { model, db } = freshModel();
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 10, 0)').run();
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 11, 0)').run();

  const result = model.create({ ...BASE, selectedOptions: [] });
  const optIds = db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ? ORDER BY optionId').all(result.data.id).map((r) => Number(r.optionId));
  assert.deepEqual(optIds, [10, 11]);
});

test('create does NOT duplicate a default already present in the payload', () => {
  const { model, db } = freshModel();
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 10, 0)').run();

  const result = model.create({ ...BASE, selectedOptions: [{ optionId: 10, quantity: 1 }] });
  const rows = db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ? AND optionId = 10').all(result.data.id);
  assert.equal(rows.length, 1, 'exactly one line for the explicitly-provided default');
});

test('create is a no-op when the property has no defaults configured', () => {
  const { model, db } = freshModel();
  const result = model.create({ ...BASE, selectedOptions: [{ optionId: 12, quantity: 1 }] });
  const ids = db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?').all(result.data.id).map((r) => Number(r.optionId));
  assert.deepEqual(ids, [12]);
});

test('create propagates the `offered` flag on default options into reservation_options', () => {
  const { model, db } = freshModel();
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 10, 1)').run();

  const result = model.create({ ...BASE, selectedOptions: [] });
  const row = db.prepare('SELECT offered FROM reservation_options WHERE reservationId = ? AND optionId = 10').get(result.data.id);
  assert.equal(Number(row.offered), 1, '`offered` default = included in the price');
});

// ── update: an included service cannot be dropped ───────────────────────────────────────
// specs/tourist-tax/tourist-tax-included-services-deduction.md rules 4-5 — the devis has the same contract as
// the fiche réservation: a property default marked « offerte » is included and mandatory, so a
// payload that omits it is corrected rather than obeyed. Still bounded by what the devis carries
// (specs/reservations/reservation-option-immutability.md rule 3).

const UPDATE_BASE = { ...BASE, startDate: inDays(1376), endDate: inDays(1378) };

test('update puts back an offered default the payload dropped', () => {
  const { model, db } = freshModel();
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 10, 1)').run();
  const devis = model.create({ ...UPDATE_BASE, selectedOptions: [] }).data;

  model.update(devis.id, { ...UPDATE_BASE, selectedOptions: [{ optionId: 12, quantity: 1 }], offeredOptionIds: [] });

  const rows = db.prepare('SELECT optionId, offered, totalPrice FROM reservation_options WHERE reservationId = ? ORDER BY optionId').all(devis.id);
  assert.deepEqual(rows.map((r) => Number(r.optionId)), [10, 12]);
  const included = rows.find((r) => Number(r.optionId) === 10);
  assert.equal(Number(included.offered), 1, 'it comes back as « comprise », not billed');
  assert.equal(Number(included.totalPrice), 0);
});

test('update does not add an offered default the devis never carried', () => {
  const { model, db } = freshModel();
  const devis = model.create({ ...UPDATE_BASE, selectedOptions: [{ optionId: 12, quantity: 1 }] }).data;
  // The operator configures the default AFTER the devis was issued: it must not reach this one.
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 10, 1)').run();

  model.update(devis.id, { ...UPDATE_BASE, selectedOptions: [{ optionId: 12, quantity: 1 }], offeredOptionIds: [] });

  const ids = db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?').all(devis.id).map((r) => Number(r.optionId));
  assert.deepEqual(ids, [12]);
});

test('update leaves a BILLED default removable', () => {
  const { model, db } = freshModel();
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, 10, 0)').run();
  const devis = model.create({ ...UPDATE_BASE, selectedOptions: [] }).data;

  model.update(devis.id, { ...UPDATE_BASE, selectedOptions: [], offeredOptionIds: [] });

  const ids = db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?').all(devis.id).map((r) => Number(r.optionId));
  assert.deepEqual(ids, [], 'a paid default is an ordinary option the operator may remove');
});
