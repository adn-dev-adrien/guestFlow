// specs/devis/devis-discount-line.md rule 2 (amended 2026-12-09, Adrien): the accommodation share of the stay discount lowers the percentage-mode
// tourist-tax base and the cancellation-insurance base, as the legacy « Réduction (%) » did — loop-dec finance-devis-6.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { calculateReservationQuote } = require('../utils/pricing');
const { todayIso } = require('../utils/localDate');
const { addDaysToIsoDate } = require('../utils/devisHelpers');

const START = addDaysToIsoDate(todayIso(), 150);
const END = addDaysToIsoDate(START, 2);
db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPercentage, touristTaxFixedAmount) VALUES (77, 'Pct', 'percentage_accommodation', 5, 0)").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (77, 'Standard', 100)").run();
const quote = (extra = {}) => calculateReservationQuote({ db, propertyId: 77, startDate: START, endDate: END, adults: 2, ...extra });
const cents = (value) => Math.round(Number(value) * 100);

test('rule 2 — percentage tourist tax: 5 % × 2 nights × 100 € × 2 adults is 9,08; a 50 % stay discount lowers the base like the legacy field: 4,56', () => {
  assert.equal(quote().touristTaxTotal, 9.08);
  assert.equal(quote({ discountPercent: 50 }).touristTaxTotal, 4.56);
  assert.equal(quote({ stayDiscount: { mode: 'percent', value: 50 } }).touristTaxTotal, 4.56);
  assert.equal(quote({ stayDiscount: { mode: 'amount', value: 100 } }).touristTaxTotal, 4.56);
  assert.equal(quote({ stayDiscount: { mode: 'percent', value: 100 } }).touristTaxTotal, 0);
});

test('rule 2 — the finalPrice is unchanged by the tax lowering: the discount still comes off the base without the tax', () => {
  const q = quote({ stayDiscount: { mode: 'percent', value: 50 } });
  assert.equal(q.finalPrice, 100);
  assert.equal(q.stayDiscount.amount, 100);
});

test('rule 2 — an amount discount shared with a paid line lowers the tax base by the accommodation\'s own share only', () => {
  const withLine = { customOptions: [{ customKey: 'Prestation', description: 'Prestation', amount: 100, offered: false, inComplement: 0 }] };
  const q = quote({ ...withLine, stayDiscount: { mode: 'amount', value: 100 } });
  assert.equal(q.stayDiscount.shares.accommodation, 66.67);
  const legacy = quote({ discountPercent: 33.335 });
  assert.ok(Math.abs(cents(q.touristTaxTotal) - cents(legacy.touristTaxTotal)) <= 2, `tax ${q.touristTaxTotal} ~ ${legacy.touristTaxTotal}`);
  assert.ok(q.touristTaxTotal < 9.08 && q.touristTaxTotal > 4.56);
});

test('rule 2 — a per-person tax (no base) is untouched by the stay discount', () => {
  db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPerDayPerPerson) VALUES (78, 'PerPerson', 'per_day_per_person', 1.2)").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (78, 'Standard', 100)").run();
  const base = { db, propertyId: 78, startDate: START, endDate: END, adults: 2 };
  assert.equal(calculateReservationQuote({ ...base, stayDiscount: { mode: 'percent', value: 50 } }).touristTaxTotal, calculateReservationQuote(base).touristTaxTotal);
});

test('rule 2 — the cancellation-insurance base (the accommodation actually charged) follows the stay discount\'s accommodation share in percent mode', () => {
  assert.equal(quote().cancellationInsuranceBase, 200);
  assert.equal(quote({ discountPercent: 50 }).cancellationInsuranceBase, 100);
  assert.equal(quote({ stayDiscount: { mode: 'percent', value: 50 } }).cancellationInsuranceBase, 100);
});
