// specs/pricing/pricing-components.md §3 rule 16 — on a platform stay the stay discount reaches only the lines outside the
// platform price (the ones sold « au complément »): a discount aimed at the extras / everything is not lost.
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
const propertyId = 9102;
db.prepare("INSERT INTO properties (id, name) VALUES (?, 'Plateforme')").run(propertyId);
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (?, 'Standard', 100)").run(propertyId);
const cleaning = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Ménage', 60, 'per_stay')").run().lastInsertRowid);
const breakfast = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Petit-déjeuner', 20, 'per_stay')").run().lastInsertRowid);
for (const id of [cleaning, breakfast]) db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, id);

const quote = (extra = {}) => calculateReservationQuote({
  db, propertyId, startDate: START, endDate: END, adults: 2, platform: 'Booking.com',
  selectedOptions: [{ optionId: cleaning, quantity: 1, inComplement: 1 }], ...extra,
});

test('rule 16 — a 10 % discount on the extras of a Booking stay takes 6 € off the complement line, the nights stay as sold', () => {
  const q = quote({ discountPercent: 10, discountTarget: 'extras' });
  assert.equal(q.optionsTotal, 54);
  assert.equal(q.finalPrice, 354);
  assert.equal(q.discountAmount, 6);
  assert.equal(q.accommodationAdjustedPrice, 300, 'the platform price is not discounted');
});

test('rule 16 — a stay discount « Tout » reaches the complement line only, never the platform price', () => {
  const q = quote({ discountPercent: 10, discountTarget: 'all' });
  assert.equal(q.optionsTotal, 54);
  assert.equal(q.finalPrice, 354);
  assert.equal(q.accommodationAdjustedPrice, 300);
});

test('rule 16 — a line paid to the platform (not in the complement) is not discounted', () => {
  const q = quote({
    discountPercent: 10, discountTarget: 'extras',
    selectedOptions: [{ optionId: cleaning, quantity: 1, inComplement: 1 }, { optionId: breakfast, quantity: 1, inComplement: 0 }],
  });
  assert.equal(q.optionsTotal, 54 + 20);
});
