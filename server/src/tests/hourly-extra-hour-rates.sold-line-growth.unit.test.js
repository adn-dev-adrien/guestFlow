// specs/resources/hourly-extra-hour-rates.md rule 9 (loop r2 R2-1) — a SOLD bath line whose hours change follows the same day-band ranks as the same hours on a new
// stay: the added hours at the first / following rates after the free minutes, a reduction refunding what those hours cost fresh, never the first-hour rate
// per added hour nor the average per removed one. An unchanged line, a frozen sale within its sold hours and an offered line keep their stored figure.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { skipWithout } = require('../plugins/sdk/testing');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { liveHourlyResources, withdrawHourlyResources } = require('./hourlyResourcesFixture');
const { shimReadViews } = require('./readViewsFixture');

const SKIP = { skip: skipWithout(['hourly-resources']) };

function build(freeMinutes) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT NOT NULL, depositPercent REAL DEFAULT 30, depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7, defaultCheckIn TEXT DEFAULT '15:00', defaultCheckOut TEXT DEFAULT '10:00', touristTaxPerDayPerPerson REAL DEFAULT 0, touristTaxMode TEXT DEFAULT 'per_day_per_person', touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0, basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0);
CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL, label TEXT DEFAULT 'Standard', pricePerNight REAL NOT NULL DEFAULT 100, pricingMode TEXT NOT NULL DEFAULT 'fixed', progressiveTiers TEXT NOT NULL DEFAULT '[]', dateRanges TEXT NOT NULL DEFAULT '[]', color TEXT NOT NULL DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1);
CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '', priceType TEXT NOT NULL DEFAULT 'per_stay', price REAL NOT NULL DEFAULT 0, optionProgressiveTiers TEXT NOT NULL DEFAULT '[]', autoOptionType TEXT, autoEnabled INTEGER NOT NULL DEFAULT 0, autoPricingMode TEXT NOT NULL DEFAULT 'fixed', autoFullNightThreshold TEXT);
CREATE TABLE property_options ( propertyId INTEGER NOT NULL, optionId INTEGER NOT NULL, PRIMARY KEY (propertyId, optionId) );
CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT NOT NULL, quantity INTEGER NOT NULL DEFAULT 0, price REAL NOT NULL DEFAULT 0, priceType TEXT NOT NULL DEFAULT 'per_stay', isComplex INTEGER NOT NULL DEFAULT 0, propertyIds TEXT DEFAULT '[]', showsPlanningCard INTEGER NOT NULL DEFAULT 0, slotDuration INTEGER NOT NULL DEFAULT 30, hourlyEveningStart TEXT, hourlyEveningRate REAL NOT NULL DEFAULT 0, hourlyNextDayRate REAL, hourlyNextEveningRate REAL, openTime TEXT DEFAULT '12:00', closeTime TEXT DEFAULT '22:00', minimumUsageMinutes INTEGER DEFAULT 60);
CREATE TABLE property_resource_prices ( propertyId INTEGER NOT NULL, resourceId INTEGER NOT NULL, price REAL, freeMinutes INTEGER DEFAULT 0, PRIMARY KEY (propertyId, resourceId) );
`);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'M')").run();
  db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight) VALUES (1, 1, 120)').run();
  db.prepare("INSERT INTO resources (id, name, quantity, price, priceType, isComplex, showsPlanningCard, slotDuration, hourlyEveningStart, hourlyEveningRate, hourlyNextDayRate, hourlyNextEveningRate, openTime, closeTime) VALUES (14, 'Bain', 1, 30, 'per_hour', 1, 1, 30, '20:00', 50, 20, 40, '11:00', '22:00')").run();
  db.prepare('INSERT INTO property_resource_prices (propertyId, resourceId, price, freeMinutes) VALUES (1, 14, NULL, ?)').run(freeMinutes);
  return db;
}

const BASE = { propertyId: 1, startDate: '2030-07-10', endDate: '2030-07-13', adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [] }; // date-literal-ok: pure quote, no clock
const total = (db, selected, locked) => {
  const q = calculateReservationQuote({
    ...BASE, db, selectedResources: [{ resourceId: 14, ...selected }], ...(locked ? { lockedResourceLines: [locked] } : {}),
  });
  assert.ok(!q.error, JSON.stringify(q.error));
  return q.resourceLines.find((l) => l.resourceId === 14).totalPrice;
};
const fresh = (db, hours) => total(db, { quantity: hours });
// What the prod stores for the free hour of a 1 h sold line: 1 billed unit at 0 €.
const prodLock = { resourceId: 14, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 0, offered: 0 };

test('R2-1 — an added hour on a sold free-hour line costs what the same hours cost on a new stay', SKIP, () => {
  liveHourlyResources();
  const db = build(60);
  for (const hours of [2, 3, 4]) assert.equal(total(db, { quantity: hours }, prodLock), fresh(db, hours), `${hours} h`);
  assert.equal(total(db, { quantity: 3 }, prodLock), 50);
});

test('R2-1 — a sold line placed in the SAS beyond its sold hours is the fresh figure', SKIP, () => {
  liveHourlyResources();
  const db = build(60);
  const sessions = [{ date: '2030-07-12', start: '14:00', end: '17:00' }]; // date-literal-ok: pure quote
  assert.equal(total(db, { quantity: 1, sessions }, prodLock), fresh(db, 3));
});

test('R2-1 — growing and reducing a line sold with no free minutes follows the fresh figures', SKIP, () => {
  liveHourlyResources();
  const db = build(0);
  const sold3 = { resourceId: 14, quantity: 3, unitPrice: 70 / 3, billedUnits: 3, priceType: 'per_hour', totalPrice: 70, offered: 0 };
  assert.equal(total(db, { quantity: 4 }, sold3), fresh(db, 4));
  assert.equal(total(db, { quantity: 2 }, sold3), fresh(db, 2));
  assert.equal(total(db, { quantity: 3 }, sold3), 70);
});

test('R2-1 — a following rate equal to the first-hour rate gives the figure of the merge, to the cent', SKIP, () => {
  liveHourlyResources();
  const db = build(0);
  db.prepare('UPDATE resources SET hourlyNextDayRate = NULL WHERE id = 14').run();
  const sold1 = { resourceId: 14, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 30, offered: 0 };
  assert.equal(total(db, { quantity: 3 }, sold1), 90);
  assert.equal(total(db, { quantity: 3 }, { ...sold1, quantity: 2, billedUnits: 2, totalPrice: 60, unitPrice: 30 }), 90);
});

test('R2-1 — a frozen sale asking no more hours than it sold keeps its stored figure', SKIP, () => {
  liveHourlyResources();
  const db = build(0);
  const sold3 = { resourceId: 14, quantity: 3, unitPrice: 25, billedUnits: 3, priceType: 'per_hour', totalPrice: 75, offered: 0, soldFrozen: true };
  assert.equal(total(db, { quantity: 3 }, sold3), 75);
  assert.equal(total(db, { quantity: 2 }, sold3), 75);
});

test('R2-1 — without the plugin the declared hours are billed by the core merge (nothing throws)', () => {
  withdrawHourlyResources();
  const db = build(0);
  const sold1 = { resourceId: 14, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 30, offered: 0 };
  assert.equal(total(db, { quantity: 3 }, sold1), 90);
});
