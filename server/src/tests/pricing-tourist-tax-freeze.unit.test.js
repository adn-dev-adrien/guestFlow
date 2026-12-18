const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

// specs/tourist-tax/tourist-tax-freeze-past-with-refresh.md — when `freezeTouristTax` is set, the quote pins the
// tourist-tax AMOUNT to the provided `frozenTouristTaxTotal` / `frozenTouristTaxRate` (a past
// reservation's stored values) instead of recomputing from current property settings. The routing
// (balance / complément) still applies to that frozen amount.

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite', touristTaxPerDayPerPerson: 1.20 }); // the hand table defaulted touristTaxPerDayPerPerson to 1.20; the real default is 0
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}

const BASE = {
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12', // 2 nights
  checkInTime: '15:00', checkOutTime: '10:00', adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '', depositPaid: false, balancePaid: false, platform: 'direct',
};

test('without freeze → the tourist tax is recomputed live (2 adults × 2 nights × 1.20 = 4.80)', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE, db });
  assert.equal(q.touristTaxTotal, 4.80);
  db.close();
});

test('freezeTouristTax → the quote pins the stored amount/rate (not the recompute)', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db,
    freezeTouristTax: true, frozenTouristTaxTotal: 7, frozenTouristTaxRate: 1.75,
  });
  assert.equal(q.touristTaxTotal, 7, 'amount frozen to the stored value');
  assert.equal(q.touristTaxRate, 1.75, 'rate frozen to the stored value');
  assert.equal(q.touristTaxOriginalTotal, 7);
  db.close();
});

test('freeze still routes the (frozen) tax through the schedule — direct → in the balance/total', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db,
    freezeTouristTax: true, frozenTouristTaxTotal: 7, frozenTouristTaxRate: 1.75,
  });
  // Direct: tax in the balance → total du séjour = finalPrice + frozen tax.
  assert.equal(q.totalStayPrice, q.finalPrice + 7);
  assert.equal(q.touristTaxCollectedOnArrival, false);
  db.close();
});

test('freeze with a 0 stored amount pins 0 (e.g. an old import) — refresh would pull the computed value', () => {
  const db = createDb();
  const q = calculateReservationQuote({
    ...BASE, db,
    freezeTouristTax: true, frozenTouristTaxTotal: 0, frozenTouristTaxRate: 0,
  });
  assert.equal(q.touristTaxTotal, 0);
  assert.equal(q.totalStayPrice, q.finalPrice);
  db.close();
});
