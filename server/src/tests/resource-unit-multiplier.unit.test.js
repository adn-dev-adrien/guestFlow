// specs/pricing/pricing-components.md rule 130 — the quote serves each resource line's `unitMultiplier` (billed units of one
// quantity on that stay); the fiche only multiplies / divides by it. Money is unchanged: stored quantity × multiplier = billed units.
const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, settings, property, insertRow } = require('./testDb');

const START = addDaysToIsoDate(todayIso(), 60);
const END = addDaysToIsoDate(START, 7);

function quoteFor(priceType, quantity = 1) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Lodge', depositPercent: 0 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: JSON.stringify([{ startDate: todayIso(), endDate: addDaysToIsoDate(todayIso(), 365) }]) });
  insertRow(db, 'resources', { id: 5, name: 'Peignoir', quantity: 20, price: 2, priceType });
  const q = calculateReservationQuote({
    db, propertyId: 1, adults: 2, children: 1, teens: 0, babies: 0, checkInTime: '15:00', checkOutTime: '10:00', startDate: START, endDate: END,
    selectedOptions: [], customOptions: [], selectedResources: [{ resourceId: 5, quantity }], discountPercent: 0, customPrice: '',
  });
  db.close();
  return q.resourceLines[0];
}

test('a resource line serves its unit multiplier for every price type', () => {
  assert.equal(quoteFor('per_stay').unitMultiplier, 1);
  assert.equal(quoteFor('per_person').unitMultiplier, 3);
  assert.equal(quoteFor('per_night').unitMultiplier, 7);
  assert.equal(quoteFor('per_person_per_night').unitMultiplier, 21);
});

test('per person per night: the price is quantity × multiplier × unit price, to the cent', () => {
  const line = quoteFor('per_person_per_night', 1);
  assert.equal(line.totalPrice, 21 * 2);
  assert.equal(quoteFor('per_person_per_night', 2).totalPrice, 2 * line.unitMultiplier * 2);
});
