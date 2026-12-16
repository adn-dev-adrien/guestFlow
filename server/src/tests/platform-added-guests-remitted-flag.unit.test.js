// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, loop 2 finance-devis-c1) — on a platform that remits the tax itself, the « Taxe de séjour en complément »
// flag has no meaning: our only tax there is the added guests', already collected in the complement, so the flag never erases it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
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
  db.prepare("INSERT INTO properties (id, name, basePriceIncludedGuests, extraGuestPrice, extraGuestPriceUnit, touristTaxPerDayPerPerson, touristTaxMode) VALUES (1, 'Gite', 2, 20, 'per_night', 1.2, 'per_day_per_person')").run();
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
const FROZEN = { freezeTouristTax: true, frozenTouristTaxRate: 1.2, frozenTouristTaxOccupants: 2, frozenTouristTaxBaseHt: 0 };

for (const [label, adults, expected] of [['+1 adult', 3, 2.4], ['+2 adults', 4, 4.8]]) {
  test(`rule 3 — remitting platform with the complement flag on, ${label}: the added tax is kept in the total and the complement`, () => {
    const q = quote('remits', { adults, touristTaxInComplement: true });
    assert.equal(q.touristTaxAddedGuestsAmount, expected);
    assert.equal(q.touristTaxTotal, expected);
    assert.equal(q.touristTaxAddedGuestsAdults, adults - 2);
    assert.equal(q.touristTaxPlatformAmount, Math.round((q.touristTaxOriginalTotal - expected) * 100) / 100, 'the struck part stays the sold party only');
    const same = quote('remits', { adults });
    assert.equal(q.complementAmount, same.complementAmount, 'the flag moves nothing on an offered tax');
    assert.equal(q.finalPrice, same.finalPrice);
  });
}

test('rule 3 — remitting platform, flag on, solde paid (frozen): the added tax is still counted once', () => {
  const q = quote('remits', { ...FROZEN, adults: 4, touristTaxInComplement: true, frozenTouristTaxTotal: 0, storedTouristTaxAddedGuests: 0 });
  assert.equal(q.touristTaxTotal, 4.8);
});

test('rule 3 — the flag still forces the whole tax to the complement on a reversing platform (not an offered tax)', () => {
  const flagged = quote('reversed', { adults: 3, touristTaxInComplement: true });
  assert.equal(flagged.touristTaxTotal, 7.2, 'whole tax');
  assert.equal(flagged.touristTaxAddedGuestsAmount, 0, 'no separate added share: the whole tax is already in the complement');
});

test('rule 3 — nobody added: a remitting platform with the flag on still owes nothing', () => {
  const q = quote('remits', { touristTaxInComplement: true });
  assert.equal(q.touristTaxTotal, 0);
  assert.equal(q.touristTaxAddedGuestsAmount, 0);
});
