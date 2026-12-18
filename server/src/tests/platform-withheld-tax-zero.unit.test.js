const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { setDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');
const { testDb, insertRow } = require('./testDb');

// specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 26 — spec review 2026-10-27 (agent 4 #5).
// A platform that withheld NO tourist tax (« 0 » typed in the box) is an answer; the engine served it
// as `null`, so the fiche fell back to its own estimate and printed it struck through as if the
// platform had kept it.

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
  insertRow(db, 'platforms', { id: 1, name: 'Booking', collectsTouristTax: 1, touristTaxRemittedByPlatform: 1 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04',
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const STAY = { ...BASE, platform: 'Booking', platformGrossAmount: 450 };

test('« 0 » withheld is served as 0, not as an empty box', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  const q = calculateReservationQuote({ ...STAY, db, platformTouristTaxAmount: 0 });
  assert.equal(q.touristTaxOfferedByPlatform, true);
  assert.equal(q.platformTouristTaxWithheld, 0);
  db.close();
});

test('an empty box stays null, an amount stays the amount', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  assert.equal(calculateReservationQuote({ ...STAY, db, platformTouristTaxAmount: '' }).platformTouristTaxWithheld, null);
  assert.equal(calculateReservationQuote({ ...STAY, db }).platformTouristTaxWithheld, null);
  assert.equal(calculateReservationQuote({ ...STAY, db, platformTouristTaxAmount: 12.5 }).platformTouristTaxWithheld, 12.5);
  db.close();
});

test('a negative amount stays an empty box — never an answer of 0', () => {
  setDirectChannels(['direct']);
  const db = createDb();
  assert.equal(calculateReservationQuote({ ...STAY, db, platformTouristTaxAmount: -14.4 }).platformTouristTaxWithheld, null);
  db.close();
});
