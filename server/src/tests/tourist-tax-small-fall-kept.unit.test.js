// specs/tourist-tax/tourist-tax-matches-the-office-calculation.md rule 22 (loop dec3, owner decision tourist-tax-5) — a fall of the tax under 1 €
// with nobody fewer (and no night fewer) leaves the tax the paid solde collected as it is: no « Trop-perçu 0,01 € ».
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { testDb, insertRow } = require('./testDb');

function createDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Gite', touristTaxMode: 'percentage_accommodation', touristTaxPercentage: 5, touristTaxDepartmentPercentage: 10 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  return db;
}
const BASE = {
  // date-literal-ok: the quote is priced for these dates only, nothing compares them with today
  propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-12', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '', depositPaid: false, balancePaid: false, platform: 'direct',
};
const held = (total, over = {}) => ({ total, adults: 2, occupants: 2, nights: 2, ...over });

test('a fall of one cent with the same party and nights keeps the collected tax', () => {
  const db = createDb();
  const live = calculateReservationQuote({ ...BASE, db }).touristTaxTotal;
  const q = calculateReservationQuote({ ...BASE, db, paidTaxHeld: held(live + 0.01) });
  assert.equal(q.touristTaxTotal, live + 0.01);
  db.close();
});

test('a fall of 1 € or more is still given back', () => {
  const db = createDb();
  const live = calculateReservationQuote({ ...BASE, db }).touristTaxTotal;
  const q = calculateReservationQuote({ ...BASE, db, paidTaxHeld: held(live + 1) });
  assert.equal(q.touristTaxTotal, live);
  db.close();
});

test('a guest fewer or a night fewer is still given back', () => {
  const db = createDb();
  const live = calculateReservationQuote({ ...BASE, db }).touristTaxTotal;
  assert.equal(calculateReservationQuote({ ...BASE, db, paidTaxHeld: held(live + 0.01, { adults: 3, occupants: 3 }) }).touristTaxTotal, live);
  assert.equal(calculateReservationQuote({ ...BASE, db, paidTaxHeld: held(live + 0.01, { nights: 3 }) }).touristTaxTotal, live);
  db.close();
});

test('a rise is never capped by the held tax', () => {
  const db = createDb();
  const live = calculateReservationQuote({ ...BASE, db }).touristTaxTotal;
  const q = calculateReservationQuote({ ...BASE, db, paidTaxHeld: held(live - 0.5) });
  assert.equal(q.touristTaxTotal, live);
  db.close();
});
