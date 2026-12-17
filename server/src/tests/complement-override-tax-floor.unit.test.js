// specs/sas/adjustable-complement-amounts.md §3.4 rule 33 — the floor of an adjusted arrival complement is its tourist tax, and the SERVER
// holds it, from the CURRENT quote: a field that was valid at load time (2 adults) is lifted when the party grows (4 adults), and a caller
// that never saw the form (API, SDK) cannot bill less than the tax either.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const START = addDaysToIsoDate(todayIso(), 150);
const END = addDaysToIsoDate(START, 3);
const propertyId = 9103;
db.prepare(`INSERT INTO properties (id, name, maxGuests, touristTaxMode, touristTaxPerDayPerPerson)
  VALUES (?, 'Taxe', 8, 'per_day_per_person', 1)`).run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);

const quote = (extra = {}) => calculateReservationQuote({
  db, propertyId, startDate: START, endDate: END, adults: 2, touristTaxInComplement: true, ...extra,
});

test('rule 33 — 2 adults: the complement is the tax (6 €), an override of 25 € stands', () => {
  assert.equal(quote().complementAmount, 6);
  assert.equal(quote({ complementAmountOverride: 25 }).complementAmount, 25);
});

test('rule 33 — 4 adults lift the tax to 12 €: an override of 5 € is raised to it, whatever the field held at load', () => {
  assert.equal(quote({ adults: 4 }).complementAmount, 12);
  assert.equal(quote({ adults: 4, complementAmountOverride: 5 }).complementAmount, 12);
});

test('rule 33 — the floor is the tax alone, not the accommodation: an override of 20 € above it stands', () => {
  assert.equal(quote({ adults: 4, complementAmountOverride: 20 }).complementAmount, 20);
});

test('rule 33 — without tax in the complement the floor is 0 €', () => {
  assert.equal(quote({ touristTaxInComplement: false, complementAmountOverride: 0 }).complementAmount, 0);
});
