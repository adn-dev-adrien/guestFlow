const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// Per-platform tourist-tax collection (spec rule X). Direct → owner always collects. Non-direct →
// look up `ical_sources.collectsTouristTax` for this property + platformKey:
//   collectsTouristTax = 1 → platform collects → tax offered (= 0) on the quote.
//   collectsTouristTax = 0 → owner collects → tax charged to the guest (and reaches the Suivi page).
//   no matching source        → default to "collects" (legacy backwards-compat).

function createDb({ collectsTouristTax } = {}) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Tente', touristTaxPerDayPerPerson: 1.20 }); // the hand table defaulted touristTaxPerDayPerPerson to 1.20; the real default is 0
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  if (collectsTouristTax !== undefined) {
    // collects=1 → 'platform' (offered); collects=0 → 'owner' (charged at arrival, we remit).
    insertRow(db, 'platforms', { name: 'airbnb', collectsTouristTax: collectsTouristTax ? 1 : 0, touristTaxRemittedByPlatform: collectsTouristTax ? 1 : 0 });
  }
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-12', // 2 nights
  checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false,
};

test('direct booking → owner always collects the tourist tax (charged on the quote)', () => {
  const db = createDb(); // no ical source needed for direct
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'direct' });
  assert.equal(q.touristTaxOfferedByPlatform, false);
  assert.ok(q.touristTaxTotal > 0); // 2 adults × 2 nights × 1.20 = 4.80
  assert.equal(q.touristTaxTotal, 4.80);
  db.close();
});

test('Airbnb with collectsTouristTax=1 (default) → tax is offered (= 0 in the quote)', () => {
  const db = createDb({ collectsTouristTax: true });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });
  assert.equal(q.touristTaxOfferedByPlatform, true);
  assert.equal(q.touristTaxTotal, 0);
  // The original (would-be) tourist tax is still surfaced for display purposes.
  assert.equal(q.touristTaxOriginalTotal, 4.80);
  db.close();
});

test('Airbnb with collectsTouristTax=0 → owner collects, tax is charged like a direct booking', () => {
  const db = createDb({ collectsTouristTax: false });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });
  assert.equal(q.touristTaxOfferedByPlatform, false);
  assert.equal(q.touristTaxTotal, 4.80);
  db.close();
});

test('non-direct platform with NO matching ical_source → defaults to "collects" (legacy behaviour preserved)', () => {
  const db = createDb(); // platform=airbnb but no ical_sources row → fall back to collects
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });
  assert.equal(q.touristTaxOfferedByPlatform, true);
  assert.equal(q.touristTaxTotal, 0);
  db.close();
});

test('platform key match is case-insensitive (Airbnb / AIRBNB / airbnb)', () => {
  const db = createDb({ collectsTouristTax: false });
  for (const platform of ['Airbnb', 'AIRBNB', 'airbnb']) {
    const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform });
    assert.equal(q.touristTaxOfferedByPlatform, false, platform);
    assert.equal(q.touristTaxTotal, 4.80, platform);
  }
  db.close();
});

test('missing ical_sources table → engine still returns a valid quote (defensive default = collects)', () => {
  const db = createDb();
  db.exec('DROP TABLE ical_sources'); // the helper should swallow the SQL error
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });
  assert.equal(q.touristTaxOfferedByPlatform, true);
  assert.equal(q.touristTaxTotal, 0);
  db.close();
});
