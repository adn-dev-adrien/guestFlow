const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, insertRow } = require('./testDb');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

/**
 * Property option defaults on a site devis (specs/site/site-booking-notifications.md §3 rules 13–15).
 *
 * Drives `devisModel.create` (what the public booking-request controller calls). The property has
 * two default options:
 *   - a PAID default that ALSO carries an autoOptionType but is not auto-enabled (the cross-check
 *     with the §1 filter fix) → must persist WITH its price;
 *   - an OFFERED default → must persist SELECTED but at totalPrice 0 with offered=1.
 * The visitor adds one extra paid option; nothing must be dropped.
 */


function freshModel() {
  const db = testDb();
  db.generateDevisNumber = () => 'D-TEST-002';
  insertRow(db, 'app_settings', { id: 1, quoteValidityDays: 30, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'clients', { id: 1, firstName: 'Marie', lastName: 'Durand', email: 'marie@example.com' });
  // 8 = linen: carries an autoOptionType (bed_linen) but autoEnabled=0 → a normal selectable default.
  insertRow(db, 'options', { id: 8, title: 'Linge de lit', priceType: 'per_person', price: 7, autoOptionType: 'bed_linen', autoEnabled: 0 });
  // 6 = breakfast: autoOptionType but autoEnabled=0.
  insertRow(db, 'options', { id: 6, title: 'Petit déjeuner', priceType: 'per_person', price: 9, autoOptionType: 'breakfast', autoEnabled: 0 });
  // 3 = plain paid option, what the visitor adds explicitly.
  insertRow(db, 'options', { id: 3, title: 'Ménage', priceType: 'per_stay', price: 80 });
  // specs/options/option-property-scope.md: options are applicable only where explicitly linked — link all to Gite.
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 8), (1, 6), (1, 3)').run();
  return { model: devisModel.buildModel(db), db };
}

const BASE = {
  propertyId: 1, clientId: 1, startDate: inDays(-53), endDate: inDays(-50),
  adults: 2, children: 0, teens: 0, babies: 0,
  checkInTime: '15:00', checkOutTime: '10:00', platform: 'direct',
};

test('paid default (with autoOptionType, autoEnabled=0) + offered default both land on the devis', () => {
  const { model, db } = freshModel();
  // 8 = PAID default; 6 = OFFERED default.
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 8, offered: 0 });
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 6, offered: 1 });

  // The visitor only sends one extra paid option; the defaults are enforced server-side.
  const result = model.create({ ...BASE, selectedOptions: [{ optionId: 3, quantity: 1 }], selectedResources: [] });
  const rows = db.prepare('SELECT optionId, totalPrice, offered FROM reservation_options WHERE reservationId = ? ORDER BY optionId').all(result.data.id);
  const byId = new Map(rows.map((r) => [Number(r.optionId), r]));

  assert.ok(byId.has(8), 'paid default present');
  assert.equal(Number(byId.get(8).offered), 0, 'paid default not offered');
  assert.ok(Number(byId.get(8).totalPrice) > 0, 'paid default carries its price (2 pers × 7)');

  assert.ok(byId.has(6), 'offered default present');
  assert.equal(Number(byId.get(6).offered), 1, 'offered default flagged offered');
  assert.equal(Number(byId.get(6).totalPrice), 0, 'offered default billed at 0');

  assert.ok(byId.has(3), "visitor's explicit option present");
});

test('a default carrying an autoOptionType is NOT dropped by the option filter (cross-check with §1 fix)', () => {
  const { model, db } = freshModel();
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 8, offered: 0 });

  const result = model.create({ ...BASE, selectedOptions: [], selectedResources: [] });
  const ids = db.prepare('SELECT optionId FROM reservation_options WHERE reservationId = ?').all(result.data.id).map((r) => Number(r.optionId));
  assert.deepEqual(ids, [8], 'the bed_linen default survived the merge + filter');
});

test('Gîte case: an OFFERED bed-linen default (countsAsBedLinen) lands on the devis at 0 €', () => {
  // Mirrors the live Gîte: "Linge de lits" (option 8, bed_linen, autoEnabled=0, countsAsBedLinen=1)
  // is a property default flagged offered. With no visitor selection, it must still appear on the
  // devis at 0 € + offered=1 — which is what drives the BedLinenInputsBlock (bed config) to show.
  const { model, db } = freshModel();
  db.prepare('UPDATE options SET countsAsBedLinen = 1 WHERE id = 8').run();
  insertRow(db, 'property_option_defaults', { propertyId: 1, optionId: 8, offered: 1 });

  const result = model.create({ ...BASE, selectedOptions: [], selectedResources: [] });
  const row = db.prepare('SELECT totalPrice, offered FROM reservation_options WHERE reservationId = ? AND optionId = 8').get(result.data.id);
  assert.ok(row, 'the offered bed-linen default is persisted');
  assert.equal(Number(row.offered), 1, 'flagged offered');
  assert.equal(Number(row.totalPrice), 0, 'billed at 0 €');
});
