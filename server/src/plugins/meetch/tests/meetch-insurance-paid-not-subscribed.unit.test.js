// Every test here reads the website-booking plugin (plugin removal matrix, rules 3-4).
if (!require('../../sdk/testing').requirePlugins(['website-booking'])) return;
require('../../website-booking/tests/isolatedDb');
// specs/plugins/meetch-cancellation-insurance.md rules 27, 28 (loop dec3 insurance-3) — insurance paid on a stay that has started: no policy is bought, and the fiche
// says so; the site offers no insurance from the arrival day.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

require('../../../domains/pricing/utils/reservationHelpers').getTodayIsoDate = () => '2026-05-01'; // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.

const { buildModel: buildOptionsModel } = require('../../../domains/catalogue/models/optionsModel');
const { testDb, settings, property, option, insertRow } = require('../../../tests/testDb');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const { createInsuranceProcessor } = require('../pricing');
const { createMeetchController } = require('../controller');
const { createTables } = require('../migrations');
const { buildModel } = require('../subscriptionsModel');
const { freshMeetchDb, fakeMeetchSettings, insertReservation, silentLogger } = require('./meetchFixtures');
const { fakeRes } = require('../../../tests/fakeRes');

const TODAY = new Date('2027-07-01T09:00:00Z'); // date-literal-ok: the clock injected into the controller.

function blockOf(db, id) {
  const ctl = createMeetchController({ db, model: buildModel(db), settingsModel: fakeMeetchSettings(), now: () => TODAY, logger: silentLogger });
  return ctl.buildFicheBlock(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(id));
}

test('rule 27 — paid insurance, stay started, no job: « Assurance payée, non souscrite »', () => {
  const db = freshMeetchDb();
  buildModel(db).storePremium('preprod', 'prod_1', 30000, 15, '2020-01-01T00:00:00Z'); // date-literal-ok: the first trace of Meetch pricing, before the stays.
  const started = insertReservation(db, { startDate: '2027-07-01', endDate: '2027-07-04' }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  const unpaid = insertReservation(db, { startDate: '2027-07-01', endDate: '2027-07-04', depositPaid: 0 }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  const offered = insertReservation(db, { startDate: '2027-07-01', endDate: '2027-07-04', insuranceOffered: 1 }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  assert.deepEqual([blockOf(db, started).status, blockOf(db, started).warning], ['not_subscribed', 'paid_not_subscribed']);
  assert.equal(blockOf(db, unpaid), null, 'nothing paid: nothing to say');
  assert.equal(blockOf(db, offered).warning, 'paid_not_subscribed');
  db.close();
});

test('rule 27 — a stay insured before Meetch was live (Neat, or no processor) raises no alarm', () => {
  const db = freshMeetchDb();
  const started = insertReservation(db, { startDate: '2027-07-01', endDate: '2027-07-04' }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  assert.equal(blockOf(db, started), null, 'Meetch never priced nor subscribed anything');
  buildModel(db).storePremium('preprod', 'prod_1', 30000, 15, '2999-01-01T00:00:00Z'); // date-literal-ok: Meetch first seen long after the stay was sold.
  assert.equal(blockOf(db, started), null, 'sold before the first trace of Meetch');
  db.close();
});

test('rule 28 — the public quote offers no insurance on the arrival day, nor before', async () => {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Lodge', defaultCheckIn: '16:00', defaultCheckOut: '10:00', basePriceIncludedGuests: 0, extraGuestPrice: 0, extraGuestPriceUnit: 'per_stay', maxBabies: 2 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]' }); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  option(db, { id: 42, title: 'Assurance annulation', priceType: 'percent_of_stay', price: 4, isCancellationInsurance: 1 });
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 42)').run();
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createTables(db);
  const model = buildModel(db);
  model.storePremium('preprod', 'prod_1', 30000, 15, new Date().toISOString());
  createContext('meetch', {}).quotePostProcessor(createInsuranceProcessor({
    settings: fakeMeetchSettings(), cacheModel: () => model, buildClient: () => { throw new Error('no network'); }, logger: silentLogger,
  }));
  const orig = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    const mocks = {
      '../../database': db,
      '../../domains/catalogue/models/optionsModel': buildOptionsModel(db),
      '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available: 5 }) },
      '../../domains/catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
      './publicCatalogController': { computeBlockedDates: () => [], rangeHasBlockedNight: () => false },
    };
    return Object.prototype.hasOwnProperty.call(mocks, id) ? mocks[id] : orig.call(this, id);
  };
  let controller;
  try {
    const m = '../../website-booking/controllers/publicQuoteController';
    delete require.cache[require.resolve(m)];
    controller = require(m);
  } finally { Module.prototype.require = orig; }
  const ask = async (startDate, endDate) => {
    const res = fakeRes();
    await controller.quote({ body: { propertyId: 1, startDate, endDate, adults: 2, children: 0, teens: 0, babies: 0, options: [] } }, res); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
    return res.body.data.cancellationInsurance;
  };
  assert.equal(await ask('2026-05-01', '2026-05-04'), null, 'arrival today'); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  assert.ok((await ask('2026-05-02', '2026-05-05')).amount > 0, 'tomorrow: still offered'); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  registry.reset();
  db.close();
});
