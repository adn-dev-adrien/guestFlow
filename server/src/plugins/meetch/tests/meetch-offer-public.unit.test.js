require('../../website-booking/tests/isolatedDb');
// specs/plugins/meetch-cancellation-insurance.md rules 11-12, 24 (the public offer: percentage label before the dates, notice
// link) and rule 23 (taken on the site = the same line on the fiche, at the Meetch-derived price). The REAL engine and
// the REAL options model run on an in-memory database; only Meetch's answer is a warmed cache.

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const Database = require('better-sqlite3');

// The public boundary refuses a stay starting before today and these fixtures' dates are fixed.
require('../../../domains/pricing/utils/reservationHelpers').getTodayIsoDate = () => '2026-01-01'; // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.

const { buildModel } = require('../../../domains/catalogue/models/optionsModel');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const { toPublicCancellationInsurance } = require('../../website-booking/publicProjections');
const { createInsuranceProcessor } = require('../pricing');
const { createTables } = require('../migrations');
const { buildModel: buildMeetchModel } = require('../subscriptionsModel');
const { fakeMeetchSettings, silentLogger } = require('./meetchFixtures');
const { skipWithout } = require('../../sdk/testing');

// This suite reads the website-booking plugin (plugin removal matrix, rules 3-4).
const SKIP = { skip: skipWithout(['website-booking']) };

const NOTICE = 'https://meetch.example/notice.pdf';

function withMocks(modules, fn) {
  const origRequire = Module.prototype.require;
  Module.prototype.require = function patched(id) {
    if (Object.prototype.hasOwnProperty.call(modules, id)) return modules[id];
    return origRequire.call(this, id);
  };
  try { return fn(); } finally { Module.prototype.require = origRequire; }
}

function fakeRes() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function quoteDb({ percent = 4 } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT, maxBabies INTEGER DEFAULT 2, depositPercent REAL DEFAULT 0,
      depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7,
      defaultCheckIn TEXT DEFAULT '16:00', defaultCheckOut TEXT DEFAULT '10:00',
      touristTaxPerDayPerPerson REAL DEFAULT 0, touristTaxMode TEXT DEFAULT 'per_day_per_person',
      touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0,
      basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0, extraGuestPriceUnit TEXT DEFAULT 'per_stay');
    CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER, label TEXT, pricePerNight REAL DEFAULT 100,
      pricingMode TEXT DEFAULT 'fixed', progressiveTiers TEXT DEFAULT '[]', dateRanges TEXT DEFAULT '[]',
      color TEXT DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1, maxNights INTEGER);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, titleEn TEXT DEFAULT '', description TEXT,
      priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0, optionProgressiveTiers TEXT DEFAULT '[]',
      autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0, autoPricingMode TEXT DEFAULT 'fixed',
      autoFullNightThreshold TEXT, showsPlanningCard INTEGER DEFAULT 0, cardRepeat TEXT,
      displayToClient INTEGER DEFAULT 1, isCancellationInsurance INTEGER DEFAULT 0);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE property_option_prices (propertyId INTEGER, optionId INTEGER, price REAL DEFAULT 0,
      PRIMARY KEY (propertyId, optionId));
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, quantity INTEGER DEFAULT 0, price REAL DEFAULT 0,
      priceType TEXT DEFAULT 'per_stay', isComplex INTEGER DEFAULT 0);
    CREATE TABLE resource_properties (propertyId INTEGER, resourceId INTEGER, PRIMARY KEY (propertyId, resourceId));
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, vatRate REAL NOT NULL DEFAULT 10);
  `);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Aventura Lodge')").run();
  db.prepare(`INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges)
    VALUES (1, 1, 100, '[{"startDate":"2026-01-01","endDate":"2026-12-31"}]')`).run(); // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  if (percent > 0) {
    db.prepare(`INSERT INTO options (id, title, description, priceType, price, isCancellationInsurance)
      VALUES (42, 'Assurance annulation', 'Garantie annulation.', 'percent_of_stay', ?, 1)`).run(percent);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 42)').run();
  }
  return db;
}

async function publicQuote(db, body) {
  const controller = withMocks({
    '../../database': db,
    '../../domains/catalogue/models/optionsModel': buildModel(db),
    '../../domains/catalogue/models/resourcesModel': { list: () => [], getBabyBedAvailability: () => ({ available: 5 }) },
    '../../domains/catalogue/models/propertyOptionDefaultsModel': { listForProperty: () => [] },
    './publicCatalogController': { computeBlockedDates: () => [], rangeHasBlockedNight: () => false },
  }, () => {
    const m = '../../website-booking/controllers/publicQuoteController';
    delete require.cache[require.resolve(m)];
    return require(m);
  });
  const res = fakeRes();
  await controller.quote({ body }, res);
  return res;
}


// A live meetch declaring its real processor over a cache already holding the 5 % premium of a 300 € stay (15 €).
function offerMeetch(db, cfg = {}) {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createTables(db);
  const model = buildMeetchModel(db);
  model.storePremium('preprod', 'prod_1', 30000, 15, new Date().toISOString());
  createContext('meetch', {}).quotePostProcessor(createInsuranceProcessor({
    settings: fakeMeetchSettings(cfg), cacheModel: () => model,
    buildClient: () => { throw new Error('no network in a unit test'); }, logger: silentLogger,
  }));
}

test.afterEach(() => registry.reset());

const STAY = {
  propertyId: 1, startDate: '2026-05-01', endDate: '2026-05-04', // 3 nights × 100 € // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  adults: 2, children: 0, teens: 0, babies: 0,
};

test('rule 12 — the projection states the total percentage and carries the notice link', SKIP, () => {
  const option = { id: 42, title: 'Assurance annulation', priceType: 'per_stay', price: 0 };
  const out = toPublicCancellationInsurance(option, { dynamicPrice: true, offer: { percent: 6.5, documentsUrl: NOTICE } });
  assert.equal(out.priceLabel, '6,5 % du montant du séjour');
  assert.equal(out.priceType, 'percent_of_stay');
  assert.equal(out.percent, 6.5);
  assert.equal(out.documentsUrl, NOTICE);
  const en = toPublicCancellationInsurance(option, { dynamicPrice: true, offer: { percent: 6.5, documentsUrl: NOTICE }, lang: 'en' });
  assert.match(en.priceLabel, /^6,5 % /);
  const plain = toPublicCancellationInsurance(option, { dynamicPrice: true });
  assert.equal(plain.priceLabel, 'Tarif calculé pour vos dates de séjour');
  assert.equal(plain.documentsUrl, null);
});

test('rule 12 — the quote shows the amount after the dates, and the preview is the billed line (rule 23)', SKIP, async () => {
  const db = quoteDb({ percent: 4 });
  offerMeetch(db);
  const preview = (await publicQuote(db, { ...STAY, options: [] })).body.data;
  assert.equal(preview.cancellationInsurance.amount, 19.5, '15 € premium + 1,5 points of 300 €');
  assert.equal(preview.cancellationInsurance.priceLabel, '6,5 % du montant du séjour');
  assert.equal(preview.cancellationInsurance.documentsUrl, NOTICE);
  assert.equal(preview.optionsTotal, 0);
  const taken = (await publicQuote(db, { ...STAY, options: [{ optionId: 42, quantity: 1 }] })).body.data;
  assert.equal(taken.cancellationInsurance.selected, true);
  assert.equal(taken.options.find((o) => o.optionId === 42).total, 19.5, 'the line the fiche will carry');
  assert.equal(taken.totalStayPrice, 319.5);
  db.close();
});

test('rule 12 — without the notice link the plugin is not ready: the static tariff applies, no link', SKIP, async () => {
  const db = quoteDb({ percent: 4 });
  offerMeetch(db, { documentsUrl: '' });
  const ins = (await publicQuote(db, { ...STAY, options: [] })).body.data.cancellationInsurance;
  assert.equal(ins.amount, 12, 'the Options tariff: 4 % of 300 €');
  assert.equal(ins.documentsUrl, null);
  db.close();
});
