// specs/devis/devis-discount-line.md rule 2 (amended 2026-12-09, Adrien): the nights' part of the accommodation share of the stay discount lowers the
// percentage-mode tourist-tax base, as the legacy « Réduction (%) » did (the extra-guest surcharge's part never touches it); the
// cancellation-insurance base is never lowered — loop-dec finance-devis-6.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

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

test('rule 2 — the cancellation insurance nets to the rate × the discounted accommodation, once, in percent and amount mode (base not lowered)', () => {
  db.prepare("INSERT INTO properties (id, name) VALUES (79, 'Ins')").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (79, 'Standard', 100)").run();
  const optionId = Number(db.prepare("INSERT INTO options (title, priceType, price, isCancellationInsurance) VALUES ('Assurance annulation', 'percent_of_stay', 4, 1)").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (79, ?)').run(optionId);
  const start = addDaysToIsoDate(todayIso(), 150);
  const q = (extra = {}) => calculateReservationQuote({
    db, propertyId: 79, startDate: start, endDate: addDaysToIsoDate(start, 3), adults: 2, selectedOptions: [{ optionId, quantity: 1 }], ...extra,
  });
  const net = (quoted) => Math.round((quoted.optionLines.find((l) => l.optionId === optionId).totalPrice - quoted.stayDiscount.shares.options * 1) * 100) / 100;
  assert.equal(q().finalPrice, 312);
  assert.equal(q({ discountPercent: 50 }).finalPrice, 156);
  const percent = q({ stayDiscount: { mode: 'percent', value: 50 } });
  assert.equal(percent.cancellationInsuranceBase, 300);
  assert.equal(net(percent), 6);
  assert.equal(percent.finalPrice, 156);
  const amount = q({ stayDiscount: { mode: 'amount', value: 150 } });
  assert.equal(amount.cancellationInsuranceBase, 300);
  assert.equal(amount.finalPrice, 312 - 150);
  assert.ok(Math.abs(net(amount) - 0.04 * (300 - amount.stayDiscount.shares.accommodation)) < 0.02);
});

test('rule 2 — with an extra-guest surcharge only the nights\' part of the share lowers the base: 4,56 like the legacy field, in percent and amount mode', () => {
  db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPercentage, touristTaxFixedAmount, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit) VALUES (80, 'Pct+', 'percentage_accommodation', 5, 0, 2, 50, 'per_stay')").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (80, 'Standard', 100)").run();
  const q4 = (extra = {}) => calculateReservationQuote({ db, propertyId: 80, startDate: START, endDate: END, adults: 4, ...extra });
  assert.equal(q4().extraGuestSurcharge, 100);
  assert.equal(q4().touristTaxTotal, 9.12);
  assert.equal(q4({ discountPercent: 50 }).touristTaxTotal, 4.56);
  assert.equal(q4({ stayDiscount: { mode: 'percent', value: 50 } }).touristTaxTotal, 4.56);
  assert.equal(q4({ stayDiscount: { mode: 'amount', value: 150 } }).touristTaxTotal, 4.56);
  assert.equal(q4({ stayDiscount: { mode: 'percent', value: 100 } }).touristTaxTotal, 0);
});
