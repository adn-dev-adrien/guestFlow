// specs/pricing/pricing-components.md §3 rules 17, 50 and 70 — PLATFORM PRICE alone: the gross pin (accommodation = gross − extra
// guests in the gross − lines inside the platform price − withheld / reversed tax, floored at 0, to the cent), the
// display gross-up `grossFromNet` shared with the engine, the settings schema, and the pin against the engine's quote.
const test = require('node:test');
const assert = require('node:assert/strict');
const platformPrice = require('../domains/pricing/utils/pricing/platformPrice');
const engine = require('../domains/pricing/utils/pricing');
const { testDb, insertRow } = require('./testDb');
const { settingsSchema } = platformPrice;

const { resolvePlatformPrice, grossFromNet } = platformPrice;

// Amended 2026-11-26 (specs/platforms/platform-host-statement-and-commission-vat.md rules 1, 3, 7): the gross is the host amount of the statement; the only
// tax term left is the signed gap between what the platform paid for the tax and GuestFlow's own, which goes into the accommodation.
test('rule 17 — the accommodation is the gross less the terms the platform price already holds, plus the tax gap', () => {
  const { accommodation } = resolvePlatformPrice({
    gross: 500, extraGuestsInBrut: 40, platformLines: 60, taxGap: 10,
  });
  assert.equal(accommodation, 410);
});

test('rule 17 — platformLines may be a list of line totals, summed to the cent', () => {
  assert.equal(resolvePlatformPrice({ gross: 100, platformLines: [10.1, 20.2] }).accommodation, 69.7);
  assert.equal(resolvePlatformPrice({ gross: 100, platformLines: [] }).accommodation, 100);
});

test('rule 17 — the tax gap is signed: a platform that paid more tax than ours raises the accommodation, less lowers it', () => {
  assert.equal(resolvePlatformPrice({ gross: 100, taxGap: 7 }).accommodation, 107);
  assert.equal(resolvePlatformPrice({ gross: 100, taxGap: -7 }).accommodation, 93);
  assert.equal(resolvePlatformPrice({ gross: 100 }).accommodation, 100);
});

test('rule 17 — a gross that does not cover the terms is floored at 0, never negative', () => {
  assert.equal(resolvePlatformPrice({ gross: 50, platformLines: 80 }).accommodation, 0);
});

test('rule 17 — no gross, no pin: the accommodation stays the tariff\'s (null)', () => {
  for (const gross of [null, undefined, '']) assert.equal(resolvePlatformPrice({ gross, platformLines: 5 }).accommodation, null);
});

test('rule 70 — the engine never computes a commission from a rate: commission and payout stay null in every mode', () => {
  for (const mode of ['gross', 'commission']) {
    assert.deepEqual(resolvePlatformPrice({ mode, gross: 200, commissionRate: 15 }), { accommodation: 200, commission: null, payout: null });
  }
  assert.deepEqual(resolvePlatformPrice({ mode: 'commission', gross: null, commissionRate: 15 }), { accommodation: null, commission: null, payout: null });
});

test('rule 17 — grossFromNet is the one function the catalogue grid and the engine export', () => {
  assert.equal(engine.grossFromNet, grossFromNet);
  assert.equal(grossFromNet(100, 15), 118);
  assert.equal(grossFromNet(100, 15, { rounding: 'cents' }), 117.65);
  assert.equal(grossFromNet(160, 5, { fixedCost: 9.32 }), 179);
  assert.equal(grossFromNet(100, 100), null);
  assert.equal(grossFromNet(80, -5), 80);
});

test('rule 50 — settingsSchema: a global commission rate below 100, no mode (it returns with its reader in PR B)', () => {
  const by = Object.fromEntries(settingsSchema.map((entry) => [entry.key, entry]));
  assert.equal(by.mode, undefined);
  assert.equal(by.commissionRate.scope, 'global');
  assert.equal(by.commissionRate.validate(15), null);
  assert.notEqual(by.commissionRate.validate(100), null);
  assert.notEqual(by.commissionRate.validate(-1), null);
});

function engineDb() {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Tente', touristTaxPerDayPerPerson: 1.20 }); // the hand table defaulted touristTaxPerDayPerPerson to 1.20; the real default is 0
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  insertRow(db, 'platforms', { name: 'expedia', collectsTouristTax: 1, touristTaxRemittedByPlatform: 0 });
  insertRow(db, 'ical_sources', { propertyId: 1, name: 'expedia', url: 'https://ical.test/expedia', platformKey: 'expedia', platformLabel: 'expedia' });
  return db;
}

test('rule 17 — the unit and the engine agree: the engine\'s accommodation under a reversed-tax gross is the unit\'s pin', () => {
  const db = engineDb();
  const quote = engine.__test.calculateReservationQuote({
    propertyId: 1, db, platform: 'expedia', startDate: '2026-07-10', endDate: '2026-07-12', checkInTime: '15:00', checkOutTime: '10:00', // date-literal-ok: seeded stay, nothing compares with today
    adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [], selectedResources: [],
    discountPercent: 0, customPrice: '', depositPaid: false, balancePaid: false,
    platformGrossAmount: 200, platformTouristTaxAmount: 4.8, platformCommissionAmount: 20,
  });
  const { accommodation } = resolvePlatformPrice({ gross: 200, extraGuestsInBrut: 0, platformLines: 0, taxGap: 0 });
  assert.equal(quote.accommodationAdjustedPrice, accommodation);
  assert.equal(accommodation, 200);
  db.close();
});
