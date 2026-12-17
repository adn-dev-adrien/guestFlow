// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 4 (+ rule 3 amended D-L2-3; round 3 finance-devis-d5, 2026-12-10) — on a PERCENTAGE property the tax
// base is the accommodation price, which a head count does not move: a remitting platform's stay going 2 → 4 adults adds no tax of ours
// and no « Complément de taxe de séjour » line (the extra-guest supplement stays the only complement line). Same as a reversing platform.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const financeModel = require('../domains/finance/models/financeModel');
const { shimReadViews } = require('./readViewsFixture');

const MODES = { reversed: [1, 0], remits: [1, 1] };

// 2 nights × 300 = 600 ; 2 guests free ; 20 €/guest/night ; 1,20 €/adult/night ; brut 650 (supplement 120 not in it: paid party 2).
function createDb(mode) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT, depositPercent REAL DEFAULT 0,
      depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7,
      defaultCheckIn TEXT DEFAULT '15:00', defaultCheckOut TEXT DEFAULT '10:00',
      touristTaxPerDayPerPerson REAL DEFAULT 0, touristTaxMode TEXT DEFAULT 'per_day_per_person',
      touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0,
      basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0, extraGuestPriceUnit TEXT DEFAULT 'per_stay');
    CREATE TABLE pricing_rules (id INTEGER PRIMARY KEY, propertyId INTEGER, label TEXT, pricePerNight REAL DEFAULT 300, pricingMode TEXT DEFAULT 'fixed', progressiveTiers TEXT DEFAULT '[]', dateRanges TEXT DEFAULT '[]', color TEXT DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0, optionProgressiveTiers TEXT DEFAULT '[]', autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0, autoPricingMode TEXT DEFAULT 'fixed', autoFullNightThreshold TEXT);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE property_option_defaults (propertyId INTEGER, optionId INTEGER, offered INTEGER DEFAULT 0, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, quantity INTEGER DEFAULT 0, price REAL DEFAULT 0, priceType TEXT DEFAULT 'per_stay', isComplex INTEGER DEFAULT 0, propertyIds TEXT DEFAULT '[]');
    CREATE TABLE property_resource_prices (propertyId INTEGER, resourceId INTEGER, price REAL, freeMinutes INTEGER DEFAULT 0, PRIMARY KEY (propertyId, resourceId));
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, vatRate REAL NOT NULL DEFAULT 10);
    CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT, collectsTouristTax INTEGER, touristTaxRemittedByPlatform INTEGER);
  `);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, touristTaxPerDayPerPerson, touristTaxMode, touristTaxPercentage) VALUES (1, 'Gite', 2, 20, 'per_night', 1.2, 'percentage_accommodation', 5)").run();
  db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, minNights) VALUES (1, 1, 300, 1)').run();
  db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES ('Canal', ?, ?)").run(...MODES[mode]);
  return db;
}

const BASE = {
  // date-literal-ok: a fixed future stay, nothing here compares it with today
  propertyId: 1, startDate: '2027-05-01', endDate: '2027-05-03', checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0, selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '', platform: 'Canal', platformGrossAmount: 650, platformPaidGuests: 2, platformPaidAdults: 2,
};
const REVERSED_BOX = { platformTouristTaxAmount: 4.8, platformGrossAmount: 645.2 };

const quote = (mode, input = {}) => {
  const db = createDb(mode);
  try { return calculateReservationQuote({ ...BASE, ...(mode === 'reversed' ? REVERSED_BOX : {}), db, ...input }); } finally { db.close(); }
};

for (const adults of [3, 4]) {
  test(`rule 4 — percentage property, remitting platform, 2 → ${adults} adults: no added tax, no tax line in the complement`, () => {
    const q = quote('remits', { adults });
    assert.equal(q.touristTaxAddedGuestsAmount, 0);
    assert.equal(q.touristTaxTotal, 0);
    assert.equal(q.touristTaxAddedGuestsAdults, 0);
    assert.ok(!q.complementDetailLines.some((l) => l.kind === 'tax'), 'no tax line');
    assert.ok(q.complementDetailLines.some((l) => l.kind === 'extraGuests'), 'the supplement stays');
  });
}

test('rule 4 — the reversing platform reads the same on a percentage property (no added tax from a head count alone)', () => {
  assert.equal(quote('reversed', { adults: 4 }).touristTaxAddedGuestsAmount, 0);
});

test('rule 4 — mode percentage_and_fixed is not covered by the 0: the fixed part follows the head count and a tax line is billed', () => {
  const db = createDb('remits');
  try {
    db.prepare("UPDATE properties SET touristTaxMode = 'percentage_and_fixed', touristTaxFixedAmount = 0.5").run();
    const q = calculateReservationQuote({ ...BASE, db, adults: 4 });
    assert.ok(q.touristTaxAddedGuestsAmount > 0);
    assert.ok(q.complementDetailLines.some((l) => l.kind === 'tax'), 'a tax line');
  } finally { db.close(); }
});
