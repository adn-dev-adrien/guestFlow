// specs/pricing/pricing-components.md rule 16 and specs/devis/devis-discount-line.md rule 2, amended 2026-12-10 (owner decision D-L2-6): ONE rule for
// every discount — each lowers the percentage tourist-tax base pro rata of its accommodation share: the stay discount, the manual price, the legacy
// « Réduction (%) » whatever its target (Nuits / Tout / Articles) and the legacy « Remise € » on the nights. A per-person tax ignores the base.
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
db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPercentage, touristTaxFixedAmount) VALUES (91, 'Pct', 'percentage_accommodation', 5, 0)").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (91, 'Standard', 100)").run();
const quote = (extra = {}) => calculateReservationQuote({ db, propertyId: 91, startDate: START, endDate: END, adults: 2, ...extra });

test('D-L2-6 — a legacy « Remise € » on the nights lowers the base like the same discount in percent: 100 € off 2 x 100 € = 4,56', () => {
  assert.equal(quote().touristTaxTotal, 9.08);
  assert.equal(quote({ discountPercent: 50 }).touristTaxTotal, 4.56);
  assert.equal(quote({ discountFixedAmount: 100, discountTarget: 'nights' }).touristTaxTotal, 4.56);
});

test('D-L2-6 — a legacy « Réduction (%) » aimed at Tout lowers the base by its accommodation share: 50 % Tout = 50 % Nuits', () => {
  assert.equal(quote({ discountPercent: 50, discountTarget: 'all' }).touristTaxTotal, 4.56);
  assert.equal(quote({ discountPercent: 100, discountTarget: 'all' }).touristTaxTotal, 0);
});

test('D-L2-6 — a Tout / Articles discount shared with a paid line lowers the base by the accommodation\'s own share only; Articles alone leaves it', () => {
  const withLine = { customOptions: [{ customKey: 'Prestation', description: 'Prestation', amount: 100, offered: false, inComplement: 0 }] };
  const all = quote({ ...withLine, discountFixedAmount: 100, discountTarget: 'all' });
  assert.ok(all.touristTaxTotal < 9.08 && all.touristTaxTotal > 4.56, `tax ${all.touristTaxTotal}`);
  const articles = quote({ ...withLine, discountFixedAmount: 100, discountTarget: 'extras' });
  assert.equal(articles.touristTaxTotal, 9.08, 'a discount that lands on the articles alone leaves the accommodation base');
});

test('D-L2-6 — a per-person tax stays untouched by every legacy discount', () => {
  db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPerDayPerPerson) VALUES (92, 'PerPerson', 'per_day_per_person', 1.2)").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (92, 'Standard', 100)").run();
  const base = { db, propertyId: 92, startDate: START, endDate: END, adults: 2 };
  const plain = calculateReservationQuote(base).touristTaxTotal;
  assert.equal(calculateReservationQuote({ ...base, discountFixedAmount: 100, discountTarget: 'nights' }).touristTaxTotal, plain);
  assert.equal(calculateReservationQuote({ ...base, discountPercent: 50, discountTarget: 'all' }).touristTaxTotal, plain);
});

test('D-L2-6 — the extra-guest surcharge never prorates a legacy Tout / Articles share: it is a nights share and comes off whole (Tout = Nuits, 100 % Tout = 0)', () => {
  db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, touristTaxMode, touristTaxPercentage) VALUES (93, 'Surcharge', 8, 2, 20, 'per_night', 'percentage_accommodation', 5)").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (93, 'Standard', 300)").run();
  const q = (extra) => calculateReservationQuote({ db, propertyId: 93, startDate: START, endDate: END, adults: 4, ...extra });
  const nights = q({ discountPercent: 20, discountTarget: 'nights' }).touristTaxTotal;
  assert.equal(q({ discountPercent: 20, discountTarget: 'all' }).touristTaxTotal, nights);
  assert.equal(q({ discountFixedAmount: 120, discountTarget: 'all' }).touristTaxTotal, nights);
  assert.equal(q({ discountPercent: 100, discountTarget: 'all' }).touristTaxTotal, 0);
});
