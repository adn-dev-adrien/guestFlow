const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow } = require('./testDb');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { roundMoney } = require('../domains/pricing/utils/pricing');

// Single-rate global VAT model — specs/accounting/single-vat-rate.md. The two-rate split (accommodation vs.
// standard) was collapsed to a single `app_settings.vatRate` column that drives every billable
// line of the quote (accommodation, options, custom options, resources). The legacy
// per-property `vatPercentage*` columns remain dropped — only the single global drives the quote.
// The quote payload keeps the `vatPercentageAccommodation` / `vatPercentageOptions` /
// `vatPercentageResources` field names for backward compatibility — they just always carry the
// same value now.
function createDb({ withSettings = true, vatRate = 10 } = {}) {
  const db = testDb();
  if (withSettings) {
    insertRow(db, 'app_settings', { id: 1, vatRate: vatRate });
  }
  insertRow(db, 'properties', { id: 1, name: 'Maison test' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'options', { id: 1, title: 'Ménage', priceType: 'per_stay', price: 60 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 1 });
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-12', // 2 nights → accommodation 200 TTC
  checkInTime: '15:00',
  checkOutTime: '10:00',
  adults: 2,
  children: 0,
  teens: 0,
  selectedResources: [],
  depositPaid: false,
  balancePaid: false,
  discountPercent: 0,
  customPrice: '',
};

function quoteWith(db) {
  return calculateReservationQuote({ ...BASE_INPUTS, db, selectedOptions: [{ optionId: 1, quantity: 1 }] });
}

test('accommodation, options and resources all use the single global rate', () => {
  const db = createDb({ vatRate: 10 });
  const q = quoteWith(db);
  // All three legacy payload keys carry the SAME single rate now.
  assert.equal(q.vatPercentageAccommodation, 10);
  assert.equal(q.vatPercentageOptions, 10);
  assert.equal(q.vatPercentageResources, 10);
  // Accommodation 200 TTC @10% → VAT = 200 * 10/110.
  assert.equal(q.accommodationVatAmount, roundMoney(200 * (10 / 110)));
  // Option 60 TTC @10% → VAT = 60 * 10/110.
  assert.equal(q.optionsVatAmount, roundMoney(60 * (10 / 110)));
  db.close();
});

test('TTC totals are independent of the VAT rate (VAT is extracted, not added)', () => {
  const a = quoteWith(createDb({ vatRate: 10 }));
  const b = quoteWith(createDb({ vatRate: 0 }));
  assert.equal(a.finalPrice, b.finalPrice); // 200 + 60 = 260 either way
  assert.equal(a.finalPrice, 260);
  // Only the VAT split differs.
  assert.equal(b.accommodationVatAmount, 0);
  assert.equal(b.optionsVatAmount, 0);
  assert.notEqual(a.accommodationVatAmount, 0);
  assert.notEqual(a.optionsVatAmount, 0);
});

test('missing app_settings falls back to the 10 % default', () => {
  const q = quoteWith(createDb({ withSettings: false }));
  assert.equal(q.vatPercentageAccommodation, 10);
  assert.equal(q.vatPercentageOptions, 10);
  assert.equal(q.vatPercentageResources, 10);
});

test('custom global rate flows through to the quote (e.g. 5.5 %)', () => {
  const q = quoteWith(createDb({ vatRate: 5.5 }));
  assert.equal(q.vatPercentageAccommodation, 5.5);
  assert.equal(q.vatPercentageOptions, 5.5);
  assert.equal(q.vatPercentageResources, 5.5);
  assert.equal(q.accommodationVatAmount, roundMoney(200 * (5.5 / 105.5)));
  assert.equal(q.optionsVatAmount, roundMoney(60 * (5.5 / 105.5)));
});
