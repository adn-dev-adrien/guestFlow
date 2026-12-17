// specs/options/option-day-evening-prices.md rule 4 — the option price reads carry `byMoment` from the option (subquery, not a JOIN).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const provider = require('../domains/reservations/models/settingsProviderModel');

const { db } = f;
f.seed();
db.prepare("INSERT INTO options (id, title, price, priceType, momentPricing) VALUES (901, 'Bain', 12, 'per_stay', 1), (902, 'Draps', 5, 'per_stay', 0)").run();
db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (1, 901, 12, 2), (1, 902, 5, 0)').run();

test('both reads flag an option priced by moment, and only that one', () => {
  assert.deepEqual({ ...provider.findOptionPriceWithFreeUnits(db, 901, 1) }, { price: 12, freeUnits: 2, byMoment: 1 });
  assert.deepEqual({ ...provider.findOptionPriceWithFreeUnits(db, 902, 1) }, { price: 5, freeUnits: 0, byMoment: 0 });
  assert.deepEqual({ ...provider.findOptionPrice(db, 901, 1) }, { price: 12, byMoment: 1 });
  assert.deepEqual({ ...provider.findOptionPrice(db, 902, 1) }, { price: 5, byMoment: 0 });
  assert.equal(provider.findOptionPrice(db, 901, 2), undefined);
});
