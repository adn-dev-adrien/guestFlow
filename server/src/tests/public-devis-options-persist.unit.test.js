const test = require('node:test');
const assert = require('node:assert/strict');

const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, insertRow } = require('./testDb');

/** `YYYY-MM-DD`, `days` after today: the dates of this suite hang on it (specs/tech/server-test-isolation.md rule 6). */
const inDays = (days) => addDaysToIsoDate(todayIso(), days);

/**
 * Regression guard for the site-booking options bug (specs/site/site-booking-notifications.md §1).
 *
 * `devisModel.create` is exactly what the PUBLIC booking-request controller calls, with the same
 * payload shape (`selectedOptions: [{ optionId, quantity }]`, `selectedResources: [...]`). The bug:
 * the option pre-filter dropped EVERY selected option carrying an `autoOptionType`, even when it is
 * NOT engine-managed (`autoEnabled = 0`) — so breakfast / linen chosen on the website vanished from
 * the devis. The fix only drops genuinely engine-managed auto-options (`autoOptionType` AND
 * `autoEnabled = 1`).
 */


function freshModel() {
  const db = testDb();
  db.generateDevisNumber = () => 'D-TEST-001';
  insertRow(db, 'app_settings', { id: 1, quoteValidityDays: 30, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'clients', { id: 1, firstName: 'Marie', lastName: 'Durand', email: 'marie@example.com' });
  // Manually selectable add-ons that carry an autoOptionType but are NOT auto-enabled.
  insertRow(db, 'options', { id: 6, title: 'Petit déjeuner', priceType: 'per_person_per_night', price: 8, autoOptionType: 'breakfast', autoEnabled: 0 });
  insertRow(db, 'options', { id: 8, title: 'Linge de lit', priceType: 'per_person', price: 7, autoOptionType: 'bed_linen', autoEnabled: 0 });
  // A genuinely engine-managed auto-option (time-driven).
  insertRow(db, 'options', { id: 1, title: 'Arrivée anticipée', priceType: 'per_stay', price: 0, autoOptionType: 'early_check_in', autoEnabled: 1 });
  // A plain paid option (no autoOptionType).
  insertRow(db, 'options', { id: 3, title: 'Ménage', priceType: 'per_stay', price: 80 });
  insertRow(db, 'resources', { id: 2, name: 'Bain nordique', priceType: 'per_stay', price: 30 });
  // specs/options/option-property-scope.md: options apply only where explicitly linked — link all to Gite.
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 6), (1, 8), (1, 1), (1, 3)').run();
  return { model: devisModel.buildModel(db), db };
}

const BASE = {
  propertyId: 1, clientId: 1, startDate: inDays(-53), endDate: inDays(-50),
  adults: 2, children: 0, teens: 0, babies: 0,
  checkInTime: '15:00', checkOutTime: '10:00', platform: 'direct',
};

function optionRows(db, devisId) {
  return db.prepare('SELECT optionId, totalPrice FROM reservation_options WHERE reservationId = ? ORDER BY optionId').all(devisId);
}

test('site devis keeps manually-selected breakfast & linen (autoOptionType but autoEnabled=0)', () => {
  const { model, db } = freshModel();
  const result = model.create({
    ...BASE,
    selectedOptions: [{ optionId: 6, quantity: 2 }, { optionId: 8, quantity: 2 }, { optionId: 3, quantity: 1 }],
    selectedResources: [],
  });
  const rows = optionRows(db, result.data.id);
  const ids = rows.map((r) => Number(r.optionId));
  assert.ok(ids.includes(6), 'breakfast persisted (was dropped before the fix)');
  assert.ok(ids.includes(8), 'linen persisted (was dropped before the fix)');
  assert.ok(ids.includes(3), 'plain paid option persisted');
  const breakfast = rows.find((r) => Number(r.optionId) === 6);
  const linen = rows.find((r) => Number(r.optionId) === 8);
  assert.ok(Number(breakfast.totalPrice) > 0, 'breakfast priced (2 pers × 3 nights × 8)');
  assert.ok(Number(linen.totalPrice) > 0, 'linen priced (2 pers × 7)');
});

test('an engine-managed auto-option (autoEnabled=1) is never duplicated from the selection', () => {
  const { model, db } = freshModel();
  // The visitor "selected" the early-check-in option but kept the default arrival time → the engine
  // owns it (and won't add it without an early time). The selection copy must NOT create a stray line.
  const result = model.create({
    ...BASE,
    checkInTime: '15:00', // = default → no early arrival
    selectedOptions: [{ optionId: 1, quantity: 1 }, { optionId: 3, quantity: 1 }],
    selectedResources: [],
  });
  const ids = optionRows(db, result.data.id).map((r) => Number(r.optionId));
  assert.ok(ids.filter((id) => id === 1).length <= 1, 'early-check-in never appears twice');
  assert.ok(ids.includes(3), 'the plain option is unaffected');
});

test('site devis persists every selected resource', () => {
  const { model, db } = freshModel();
  const result = model.create({
    ...BASE,
    selectedOptions: [],
    selectedResources: [{ resourceId: 2, quantity: 1 }],
  });
  const rows = db.prepare('SELECT resourceId, totalPrice FROM reservation_resources WHERE reservationId = ?').all(result.data.id);
  assert.equal(rows.length, 1, 'one resource line');
  assert.equal(Number(rows[0].resourceId), 2, 'Bain nordique persisted');
  assert.ok(Number(rows[0].totalPrice) > 0, 'resource priced');
});
