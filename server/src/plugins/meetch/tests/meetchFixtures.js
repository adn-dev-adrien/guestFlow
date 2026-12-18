/**
 * Shared fixtures for the Meetch suites — a non-test module so no suite imports (and therefore re-runs) another
 * suite. specs/plugins/meetch-cancellation-insurance.md.
 *
 * The schema is the minimal slice the scan queries + the engine replay
 * (utils/reservationEngineInput.js) touch, in the house partial-DDL style.
 */

const Database = require('better-sqlite3');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const DDL = `
  CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT, depositPercent REAL DEFAULT 30,
    depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7,
    defaultCheckIn TEXT DEFAULT '16:00', defaultCheckOut TEXT DEFAULT '10:00',
    touristTaxPerDayPerPerson REAL DEFAULT 0, touristTaxMode TEXT DEFAULT 'per_day_per_person',
    touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0,
    basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0, extraGuestPriceUnit TEXT DEFAULT 'per_stay');
  CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER, label TEXT, pricePerNight REAL DEFAULT 100,
    pricingMode TEXT DEFAULT 'fixed', progressiveTiers TEXT DEFAULT '[]', dateRanges TEXT DEFAULT '[]',
    color TEXT DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1, maxNights INTEGER);
  CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0,
    optionProgressiveTiers TEXT DEFAULT '[]', autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0,
    autoPricingMode TEXT DEFAULT 'fixed', autoFullNightThreshold TEXT,
    showsPlanningCard INTEGER DEFAULT 0, cardRepeat TEXT, isCancellationInsurance INTEGER DEFAULT 0);
  CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
  CREATE TABLE property_option_prices (propertyId INTEGER, optionId INTEGER, price REAL DEFAULT 0,
    freeUnits REAL NOT NULL DEFAULT 0, PRIMARY KEY (propertyId, optionId));
  CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, quantity INTEGER DEFAULT 0, price REAL DEFAULT 0,
    priceType TEXT DEFAULT 'per_stay', isComplex INTEGER DEFAULT 0);
  CREATE TABLE resource_properties (propertyId INTEGER, resourceId INTEGER, PRIMARY KEY (propertyId, resourceId));
  CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT, email TEXT, phone TEXT,
    streetNumber TEXT, street TEXT, postalCode TEXT, city TEXT, address TEXT, emailLanguage TEXT DEFAULT 'fr');
  CREATE TABLE reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'reservation',
    propertyId INTEGER, clientId INTEGER, startDate TEXT, endDate TEXT,
    adults INTEGER DEFAULT 2, children INTEGER DEFAULT 0, teens INTEGER DEFAULT 0, babies INTEGER DEFAULT 0,
    babyBeds INTEGER DEFAULT 0, checkInTime TEXT DEFAULT '16:00', checkOutTime TEXT DEFAULT '10:00', platform TEXT,
    discountPercent REAL DEFAULT 0, customPrice REAL, finalPrice REAL DEFAULT 0,
    extraGuestSurchargeOffered INTEGER DEFAULT 0, touristTaxInComplement INTEGER DEFAULT 0,
    depositAmount REAL DEFAULT 0, depositDueDate TEXT, depositPaid INTEGER DEFAULT 0, depositDisabled INTEGER DEFAULT 0,
    balanceAmount REAL DEFAULT 0, balanceDueDate TEXT, balancePaid INTEGER DEFAULT 0,
    complementAmount REAL DEFAULT 0, complementPaid INTEGER DEFAULT 0, reservationNumber TEXT,
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE reservation_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER, quantity REAL, unitPrice REAL,
    billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0,
    inComplement INTEGER DEFAULT 0, acompteContribTtc REAL, soldeContribTtc REAL, cardOccurrences TEXT
  );
  CREATE TABLE reservation_custom_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, description TEXT,
    amount REAL, offered INTEGER DEFAULT 0, sortOrder INTEGER DEFAULT 0, inComplement INTEGER DEFAULT 0,
    acompteContribTtc REAL, soldeContribTtc REAL);
  CREATE TABLE reservation_resources (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, resourceId INTEGER,
    quantity REAL, unitPrice REAL, billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0,
    inComplement INTEGER DEFAULT 0, acompteContribTtc REAL, soldeContribTtc REAL, sessions TEXT);
  CREATE TABLE reservation_nights (reservationId INTEGER, date TEXT, seasonLabel TEXT, pricingMode TEXT, price REAL);
  CREATE TABLE app_settings (id INTEGER PRIMARY KEY, vatRate REAL NOT NULL DEFAULT 10);
  CREATE TABLE meetch_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, environment TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', meetchReference TEXT,
    insuredAmount REAL, premiumAmount REAL, billedAmount REAL, sentStartDate TEXT, sentEndDate TEXT,
    attempts INTEGER NOT NULL DEFAULT 0, nextAttemptAt TEXT, lastError TEXT, errorKind TEXT, lastNotifiedAt TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (environment IN ('preprod', 'production')),
    CHECK (status IN ('pending', 'active', 'failed', 'cancelled')),
    UNIQUE (reservationId, environment)
  );
  CREATE TABLE meetch_price_cache (
    environment TEXT NOT NULL, productId TEXT NOT NULL, amountCents INTEGER NOT NULL,
    premium REAL NOT NULL, fetchedAt TEXT NOT NULL, PRIMARY KEY (environment, productId, amountCents)
  );
`;

const INSURANCE_OPTION_ID = 10;

function freshMeetchDb() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  db.prepare('INSERT INTO app_settings (id) VALUES (1)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Aventura Lodge')").run();
  db.prepare(`INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges)
    VALUES (1, 1, 100, '[{"startDate":"2020-01-01","endDate":"2099-12-31"}]')`).run();
  db.prepare(`INSERT INTO options (id, title, priceType, price, isCancellationInsurance)
    VALUES (${INSURANCE_OPTION_ID}, 'Assurance annulation', 'per_night', 3, 1)`).run();
  db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (20, 'Ménage', 'per_stay', 80)").run();
  db.prepare(`INSERT INTO property_options (propertyId, optionId) VALUES (1, ${INSURANCE_OPTION_ID})`).run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 20)').run();
  db.prepare(`INSERT INTO clients (id, firstName, lastName, email, phone, emailLanguage)
    VALUES (1, 'Jeanne', 'Durand', 'jeanne@x.fr', '0601020304', 'fr')`).run();
  return db;
}

// A settings store double whose config() is fully valid for BOTH subscription and pricing.
function fakeMeetchSettings(overrides = {}) {
  return {
    config: () => ({
      environment: 'preprod', apiKey: 'key', productionApiBase: '', productId: 'prod_1', productLabel: 'Premium',
      ratePercent: 5, rateCheckedAt: '2026-12-18T10:00:00.000Z', marginPoints: 1.5, // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
      documentsUrl: 'https://meetch.example/notice.pdf',
      ...overrides,
    }),
    upsert: () => {},
  };
}

/**
 * Inserts a reservation (+ its insurance line unless `insured: false`). Defaults: direct, future
 * stay, deposit paid — i.e. qualifying for the scan (rule 14).
 */
function insertReservation(db, {
  kind = 'reservation', platform = 'direct', startDate = '2027-07-01', endDate = '2027-07-04', // date-literal-ok: fixed input of a pure function or injected clock, nothing compares it with today.
  depositPaid = 1, depositDisabled = 0, balancePaid = 0, insured = true, insuranceOffered = 0, clientId = 1,
} = {}) {
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, platform,
      depositPaid, depositDisabled, balancePaid)
    VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)
  `).run(kind, clientId, startDate, endDate, platform, depositPaid, depositDisabled, balancePaid);
  const id = Number(lastInsertRowid);
  if (insured) {
    db.prepare(`
      INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered)
      VALUES (?, ${INSURANCE_OPTION_ID}, 1, 3, 3, 'per_night', ?, ?)
    `).run(id, insuranceOffered ? 0 : 9, insuranceOffered);
  }
  return id;
}

// A scripted Meetch client factory: overrides pick the behaviour per method.
function fakeMeetchClientFactory({
  premium = 50, reference = 'MT123456', existing = null, createError = null, failWith = null, updateError = null,
} = {}) {
  const calls = { computePricing: [], createSubscription: [], findByOrderReference: [], updateSubscription: [], cancelSubscription: [] };
  const factory = () => ({
    async computePricing(productId, amount) {
      calls.computePricing.push({ productId, amount });
      if (failWith) throw failWith;
      return { price: premium, taxes: 0 };
    },
    async createSubscription(body) {
      calls.createSubscription.push(body);
      if (createError) throw createError;
      return { reference };
    },
    async findByOrderReference(ref) {
      calls.findByOrderReference.push(ref);
      return existing;
    },
    async updateSubscription(ref, body) {
      calls.updateSubscription.push({ ref, body });
      if (updateError) throw updateError;
      return { reference: ref };
    },
    async cancelSubscription(ref) {
      calls.cancelSubscription.push(ref);
      if (failWith) throw failWith;
      return { reference: ref };
    },
  });
  factory.calls = calls;
  return factory;
}

function fakePushService() {
  const sent = [];
  return { sent, sendToPref: async (prefKey, payload) => { sent.push({ prefKey, payload }); return { sent: 1 }; } };
}

const silentLogger = { log: () => {}, warn: () => {}, error: () => {} };

module.exports = {
  DDL, INSURANCE_OPTION_ID,
  freshMeetchDb, fakeMeetchSettings, insertReservation, fakeMeetchClientFactory, fakePushService, silentLogger,
};
