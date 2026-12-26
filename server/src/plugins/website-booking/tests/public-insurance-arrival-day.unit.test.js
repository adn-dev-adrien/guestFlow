require('./isolatedDb');
// specs/payments/cancellation-insurance.md rule 31 and specs/plugins/meetch-cancellation-insurance.md rule 14 (loop dec3 insurance-3) — a policy is bought before the arrival day: a quote (and so a request, which drops the line
// the same way) whose arrival is today carries no insurance line, whatever the page sent.
const test = require('node:test');
const assert = require('node:assert/strict');

require('../../../domains/pricing/utils/reservationHelpers').getTodayIsoDate = () => '2026-05-01'; // date-literal-ok: today is pinned.
const Module = require('module');

const { buildModel } = require('../../../domains/catalogue/models/optionsModel');
const { offerInsurance, withdrawInsurance } = require('../../../tests/insuranceOfferFixture');
const { testDb, settings, property, option, insertRow } = require('../../../tests/testDb');
const { fakeRes } = require('../../../tests/fakeRes');

test.before(() => offerInsurance());
test.after(() => withdrawInsurance());

function quoteOf(db, body) {
  const orig = Module.prototype.require;
  const mocks = {
    '../../database': db,
    '../../domains/catalogue/models/optionsModel': buildModel(db),
    '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available: 5 }) },
    '../../domains/catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
    './publicCatalogController': { computeBlockedDates: () => [], rangeHasBlockedNight: () => false },
  };
  Module.prototype.require = function patched(id) { return Object.prototype.hasOwnProperty.call(mocks, id) ? mocks[id] : orig.call(this, id); };
  let controller;
  try {
    const m = '../controllers/publicQuoteController';
    delete require.cache[require.resolve(m)];
    controller = require(m);
  } finally { Module.prototype.require = orig; }
  const res = fakeRes();
  return controller.quote({ body }, res).then(() => res);
}

function seed() {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Aventura Lodge' });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, label: 'Tarif', pricePerNight: 100, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' }); // date-literal-ok: tariff window of a fixture.
  option(db, { id: 42, title: 'Assurance annulation', priceType: 'percent_of_stay', price: 4, isCancellationInsurance: 1 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 42 });
  return db;
}

const STAY = { propertyId: 1, endDate: '2026-05-04', adults: 2, children: 0, teens: 0, babies: 0, options: [{ optionId: 42, quantity: 1 }] }; // date-literal-ok: fixed stay dates against a pinned today.

test('rule 31 — arrival today: the insurance line sent by a stale page is dropped, nothing billed', async () => {
  const db = seed();
  const res = await quoteOf(db, { ...STAY, startDate: '2026-05-01' }); // date-literal-ok: fixed stay dates against a pinned today.
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.cancellationInsurance, null);
  assert.equal(res.body.data.options.some((o) => o.optionId === 42), false);
  assert.equal(res.body.data.totalStayPrice, 300);
  db.close();
});

test('rule 31 — arrival tomorrow: the line is billed as before', async () => {
  const db = seed();
  const res = await quoteOf(db, { ...STAY, startDate: '2026-05-02' }); // date-literal-ok: fixed stay dates against a pinned today.
  assert.equal(res.body.data.options.find((o) => o.optionId === 42).total, 8);
  db.close();
});

test('rule 31 — a booking request drops the line through the same helper', () => {
  const db = seed();
  const { dropInsuranceFromArrivalDay } = require('../publicSelectableOptions');
  const optionsModel = buildModel(db);
  const today = { propertyId: 1, startDate: '2026-05-01', options: [{ optionId: 42, quantity: 1 }, { optionId: 7, quantity: 1 }] }; // date-literal-ok: fixed stay dates against a pinned today.
  dropInsuranceFromArrivalDay(today, { optionsModel, todayIso: '2026-05-01' }); // date-literal-ok: fixed stay dates against a pinned today.
  assert.deepEqual(today.options.map((o) => o.optionId), [7]);
  const later = { propertyId: 1, startDate: '2026-05-02', options: [{ optionId: 42, quantity: 1 }] }; // date-literal-ok: fixed stay dates against a pinned today.
  dropInsuranceFromArrivalDay(later, { optionsModel, todayIso: '2026-05-01' }); // date-literal-ok: fixed stay dates against a pinned today.
  assert.equal(later.options.length, 1);
  db.close();
});

// A live processor sells the insurance at a static price of 0 (the Meetch setup): the line is still found by its flag and dropped on the arrival day.
function seedFree() {
  const db = seed();
  db.prepare('UPDATE options SET price = 0 WHERE id = 42').run();
  db.prepare('DELETE FROM property_option_prices WHERE optionId = 42').run();
  return db;
}

test('rule 31 — static price 0 and a live processor: the quote drops the line on the arrival day', async () => {
  offerInsurance({ price: 19.5 });
  const db = seedFree();
  const res = await quoteOf(db, { ...STAY, startDate: '2026-05-01' }); // date-literal-ok: fixed stay dates against a pinned today.
  assert.equal(res.body.data.options.some((o) => o.optionId === 42), false);
  assert.equal(res.body.data.cancellationInsurance, null);
  db.close();
  offerInsurance();
});

test('rule 31 — static price 0 and a live processor: the booking request drops the line on the arrival day', () => {
  offerInsurance({ price: 19.5 });
  const db = seedFree();
  const { dropInsuranceFromArrivalDay } = require('../publicSelectableOptions');
  const today = { propertyId: 1, startDate: '2026-05-01', options: [{ optionId: 42, quantity: 1 }] }; // date-literal-ok: fixed stay dates against a pinned today.
  dropInsuranceFromArrivalDay(today, { optionsModel: buildModel(db), todayIso: '2026-05-01' }); // date-literal-ok: fixed stay dates against a pinned today.
  assert.deepEqual(today.options, []);
  db.close();
  offerInsurance();
});
