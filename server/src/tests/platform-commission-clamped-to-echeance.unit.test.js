const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { setDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');
const { testDb, insertRow } = require('./testDb');

// specs/platforms/platform-per-echeance-commission.md rules 3 and 7 — spec review 2026-10-27 (agent 4 #1).
// « Commission > its échéance amount → clamped to the amount (net cash ≥ 0). » The engine only
// floored at 0: a 100 € commission typed on a platform stay with no acompte gave a −100 € acompte net
// that finance summed as cash.

function createDb({ mode = 'percentage_accommodation', includedGuests = 2 } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Aventura lodge', touristTaxMode: mode, touristTaxPercentage: mode === 'per_day_per_person' ? 0 : 5, touristTaxDepartmentPercentage: mode === 'per_day_per_person' ? 0 : 10, touristTaxPerDayPerPerson: mode === 'per_day_per_person' ? 1.2 : 0, basePriceIncludedGuests: includedGuests, extraGuestPrice: 25, extraGuestPriceUnit: 'per_stay' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 119.93, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' });
  const addOption = db.prepare('INSERT INTO options (id, title, priceType, price) VALUES (?, ?, ?, ?)');
  addOption.run(7, 'Ménage', 'per_stay', 30);
  addOption.run(8, 'Linge de lit', 'per_person', 7);
  addOption.run(9, 'Linge de toilette', 'per_person', 8);
  addOption.run(11, 'Panier gourmand', 'per_stay', 45);
  const addApplicable = db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)');
  for (const id of [7, 8, 9, 11]) addApplicable.run(id);
  const addDefault = db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (1, ?, 1)');
  for (const id of [7, 8, 9]) addDefault.run(id);
  insertRow(db, 'resources', { id: 20, name: 'Bain nordique', quantity: 1, price: 90, priceType: 'per_stay' });
  insertRow(db, 'platforms', { id: 1, name: 'Booking', collectsTouristTax: 0, touristTaxRemittedByPlatform: 0 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const PLATFORM_STAY = { ...BASE, platform: 'Booking', platformGrossAmount: 450 };

test('an acompte commission on a stay without acompte is clamped to 0', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  const q = calculateReservationQuote({ ...PLATFORM_STAY, db, acompteCommissionAmount: 100, platformCommissionAmount: 60 });
  assert.equal(q.depositAmount, 0);
  assert.equal(q.acompteCommissionAmount, 0);
  assert.equal(q.platformCommissionAmount, 60);
  assert.equal(q.totalPlatformCommission, 60);
  db.close();
});

test('a solde commission above the solde is clamped to the solde — the net never goes negative', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  const q = calculateReservationQuote({ ...PLATFORM_STAY, db, platformCommissionAmount: 9999 });
  assert.equal(q.platformCommissionAmount, q.balanceAmount);
  assert.ok(q.platformNetReceivedAmount >= 0, `net ${q.platformNetReceivedAmount}`);
  db.close();
});

test('a commission within its échéance is kept to the cent', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  const q = calculateReservationQuote({ ...PLATFORM_STAY, db, platformCommissionAmount: 74.25 });
  assert.equal(q.platformCommissionAmount, 74.25);
  db.close();
});

// The stored figure is the engine's clamped one, so finance (which reads the column) never sees more
// commission than the échéance carried.
const fs = require('fs');
const path = require('path');
const reservationsModel = require('../domains/reservations/models/reservationsModel');

function freshModel() {
  const db = testDb();
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  insertRow(db, 'properties', { id: 1, name: 'Gite' });
  insertRow(db, 'clients', { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  return { db, model: reservationsModel.create(db) };
}

test('the reservation stores the clamped commissions, not the typed ones', () => {
  const { db, model } = freshModel();
  const quote = {
    totalPrice: 300, touristTaxRate: 0, touristTaxTotal: 0, discountPercent: 0, finalPrice: 300,
    depositAmount: 0, depositDueDate: null, balanceAmount: 300, balanceDueDate: null, complementAmount: 0,
    acompteCommissionAmount: 0, platformCommissionAmount: 300,
  };
  const id = model.insertReservation({
    propertyId: 1, clientId: 1, startDate: '2026-09-10', endDate: '2026-09-13', adults: 2,
    platform: 'Airbnb', acompteCommissionAmount: 100, platformCommissionAmount: 450,
  }, quote, { blocksPreviousNight: 0, blocksNextNight: 0 });
  const row = db.prepare('SELECT acompteCommissionAmount, platformCommissionAmount FROM reservations WHERE id = ?').get(id);
  assert.deepEqual({ ...row }, { acompteCommissionAmount: 0, platformCommissionAmount: 300 });
  db.close();
});
