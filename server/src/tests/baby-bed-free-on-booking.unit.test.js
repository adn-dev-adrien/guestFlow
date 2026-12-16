const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { shimReadViews } = require('./readViewsFixture');

const STAY_START = addDaysToIsoDate(todayIso(), 60);
const STAY_END = addDaysToIsoDate(STAY_START, 3);

// specs/options/baby-bed-supplement.md §3.7 rules 20-21 — a Booking.com reservation bills no cot (same
// effect as a 0 € unit price: no line), unless the stored reservation already holds a cot line, which
// then stays and follows the cot count. Every other channel, direct included, is unchanged at 5 € per cot.

const BABY_BED_OPTION_ID = 30;

function createDb({ price = 5, propertyPrice = null } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT, depositPercent REAL DEFAULT 0,
      depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7,
      defaultCheckIn TEXT DEFAULT '15:00', defaultCheckOut TEXT DEFAULT '10:00',
      touristTaxPerDayPerPerson REAL DEFAULT 0, touristTaxMode TEXT DEFAULT 'per_day_per_person',
      touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0,
      basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0);
    CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER, label TEXT, pricePerNight REAL DEFAULT 100,
      pricingMode TEXT DEFAULT 'fixed', progressiveTiers TEXT DEFAULT '[]', dateRanges TEXT DEFAULT '[]',
      color TEXT DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0,
      optionProgressiveTiers TEXT DEFAULT '[]', autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0,
      autoPricingMode TEXT DEFAULT 'fixed', autoFullNightThreshold TEXT);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE property_option_prices (propertyId INTEGER, optionId INTEGER, price REAL DEFAULT 0,
      freeUnits REAL NOT NULL DEFAULT 0, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, quantity INTEGER DEFAULT 0, price REAL DEFAULT 0,
      priceType TEXT DEFAULT 'per_stay', isComplex INTEGER DEFAULT 0);
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, vatRate REAL NOT NULL DEFAULT 10);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT DEFAULT 'reservation', babyBeds INTEGER);
    CREATE TABLE reservation_options (reservationId INTEGER, optionId INTEGER, quantity INTEGER, totalPrice REAL);
  `);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Aventura Lodge')").run();
  db.prepare(`INSERT INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (1, 1, 100, ?)`)
    .run(JSON.stringify([{ startDate: todayIso(), endDate: addDaysToIsoDate(todayIso(), 365) }]));
  db.prepare(`INSERT INTO options (id, title, priceType, price, autoOptionType, autoEnabled)
    VALUES (?, 'Lit bébé', 'per_stay', ?, 'baby_bed', 1)`).run(BABY_BED_OPTION_ID, price);
  db.prepare("INSERT INTO options (id, title, priceType, price) VALUES (20, 'Ménage', 'per_stay', 80)").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?)').run(BABY_BED_OPTION_ID);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 20)').run();
  if (propertyPrice != null) {
    db.prepare('INSERT INTO property_option_prices (propertyId, optionId, price) VALUES (1, ?, ?)')
      .run(BABY_BED_OPTION_ID, propertyPrice);
  }
  return db;
}

const BASE = {
  propertyId: 1, adults: 2, children: 0, teens: 0, babies: 1,
  checkInTime: '15:00', checkOutTime: '10:00',
  startDate: STAY_START, endDate: STAY_END, // 3 nights × 100 € = 300 €
  selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '',
};

const cotLine = (q) => q.optionLines.find((l) => Number(l.optionId) === BABY_BED_OPTION_ID);

const quote = (db, extra) => calculateReservationQuote({ ...BASE, db, babyBeds: 2, ...extra });

test('Booking, nothing stored: no cot line, the total is the nights alone (rule 20)', () => {
  const db = createDb();
  const q = quote(db, { platform: 'Booking' });
  assert.equal(cotLine(q), undefined);
  assert.equal(q.finalPrice, 300);
  db.close();
});

test('the platform is compared case-insensitively (rule 20)', () => {
  const db = createDb();
  assert.equal(cotLine(quote(db, { platform: 'booking' })), undefined);
  assert.equal(cotLine(quote(db, { platform: ' BOOKING ' })), undefined);
  assert.equal(cotLine(quote(db, { platform: 'Booking.com' })), undefined);
  db.close();
});

test('Booking with a stored reservation holding no cot line (cots added later): still free (rule 20)', () => {
  const db = createDb();
  db.prepare('INSERT INTO reservations (id, babyBeds) VALUES (1, 0)').run();
  assert.equal(cotLine(quote(db, { platform: 'Booking', bookingId: 1 })), undefined);
  db.close();
});

test('Booking with a cot line already stored: the line stays and follows the count (rule 21)', () => {
  const db = createDb();
  db.prepare('INSERT INTO reservations (id, babyBeds) VALUES (1, 2)').run();
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, totalPrice) VALUES (1, ?, 2, 10)')
    .run(BABY_BED_OPTION_ID);
  const q = quote(db, { platform: 'Booking', bookingId: 1, babyBeds: 3 });
  assert.equal(cotLine(q).quantity, 3);
  assert.equal(cotLine(q).totalPrice, 15);
  db.close();
});

test('Airbnb and direct still pay 5 € per cot', () => {
  const db = createDb();
  assert.equal(cotLine(quote(db, { platform: 'Airbnb' })).totalPrice, 10);
  assert.equal(cotLine(quote(db, { platform: 'direct' })).totalPrice, 10);
  assert.equal(cotLine(quote(db, {})).totalPrice, 10);
  db.close();
});

test('preview and save agree: the same engine input gives the same verdict, new or stored', () => {
  const db = createDb();
  db.prepare('INSERT INTO reservations (id, babyBeds) VALUES (1, 0)').run();
  const preview = quote(db, { platform: 'Booking' });
  const save = quote(db, { platform: 'Booking', bookingId: 1 });
  assert.equal(cotLine(preview), undefined);
  assert.equal(cotLine(save), undefined);
  assert.equal(preview.finalPrice, save.finalPrice);
  db.close();
});
