// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, D-L2-3) — on a platform that remits the tax itself, the guests added after the booking
// are taxed by nobody else: their tax goes into the complement and into the declaration, the party the platform sold stays its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const financeModel = require('../domains/finance/models/financeModel');
const { refreshReadViews } = require('../db/readViews');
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

for (const [label, added, expected] of [['+1 adult', 3, 2.4], ['+2 adults', 4, 4.8]]) {
  test(`rule 3 — remitting platform, ${label}: the added tax is in the total and the complement, the platform's part is not ours`, () => {
    const q = quote('remits', { adults: added });
    assert.equal(q.touristTaxAddedGuestsAmount, expected);
    assert.equal(q.touristTaxTotal, expected);
    assert.ok(q.complementDetailLines.some((l) => l.kind === 'tax' && l.amount === expected), 'a tax line in the complement');
    assert.equal(q.touristTaxAddedGuestsAdults, added - 2);
  });
}

test('rule 3 — remitting platform, nobody added: still no tax of ours', () => {
  const q = quote('remits');
  assert.equal(q.touristTaxAddedGuestsAmount, 0);
  assert.equal(q.touristTaxTotal, 0);
});

test('rule 3 — remitting platform, solde already paid (frozen tax): the frozen part stays intact, the added tax comes on top', () => {
  const q = quote('remits', { ...FROZEN, adults: 3, frozenTouristTaxTotal: 0, storedTouristTaxAddedGuests: 0 });
  assert.equal(q.touristTaxAddedGuestsAmount, 2.4);
  assert.equal(q.touristTaxTotal, 2.4);
  const again = quote('remits', { ...FROZEN, adults: 3, frozenTouristTaxTotal: 2.4, storedTouristTaxAddedGuests: 2.4 });
  assert.equal(again.touristTaxTotal, 2.4, 'saved again: not counted twice');
});

test('rule 3 — remitting platform, collected complement stops moving', () => {
  const q = quote('remits', { adults: 4, complementPaid: 1, complementAmount: 42.4, storedTouristTaxAddedGuests: 2.4 });
  assert.equal(q.touristTaxAddedGuestsAmount, 2.4);
  assert.equal(q.touristTaxTotal, 2.4);
});

test('rule 3 — the reversing platform is unchanged by it (rule 7bis keeps its frozen part)', () => {
  const q = quote('reversed', { adults: 3 });
  assert.equal(q.touristTaxAddedGuestsAmount, 2.4);
  assert.equal(q.touristTaxTotal, 7.2);
  const frozen = quote('reversed', { ...FROZEN, adults: 3, frozenTouristTaxTotal: 4.8, storedTouristTaxAddedGuests: 0 });
  assert.equal(frozen.touristTaxTotal, 7.2);
});

// The declaration — the stays live in the PREVIOUS month (a stay is declarable once over).
const stayMonth = (() => { const today = new Date(); return new Date(today.getFullYear(), today.getMonth() - 1, 1); })();
const pad2 = (n) => String(n).padStart(2, '0');
const month = `${stayMonth.getFullYear()}-${pad2(stayMonth.getMonth() + 1)}`;
const day = (d) => `${month}-${pad2(d)}`;

function seedDeclaration(stay = {}) {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  refreshReadViews(db);
  const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  for (const [table, column, type] of [
    ['platforms', 'collectsTouristTax', 'INTEGER'], ['platforms', 'touristTaxRemittedByPlatform', 'INTEGER'],
    ['reservations', 'platformGrossAmount', 'REAL'], ['reservations', 'platformPaidGuests', 'INTEGER'],
    ['reservations', 'platformPaidAdults', 'INTEGER'], ['reservations', 'touristTaxDeclaredAt', 'TEXT'],
    ['reservations', 'touristTaxAddedGuestsAmount', 'REAL NOT NULL DEFAULT 0'],
    ['reservations', 'touristTaxAddedGuestsDeclaredAt', 'TEXT'], ['reservations', 'touristTaxAddedGuestsAdults', 'INTEGER'],
    ['reservations', 'touristTaxDeclaredWithAddedAmount', 'REAL'], ['reservations', 'platformPaidOccupants', 'INTEGER'],
  ]) if (!columns(table).includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  db.prepare('INSERT OR REPLACE INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name, touristTaxMode, touristTaxPerDayPerPerson, basePriceIncludedGuests, extraGuestPrice) VALUES (1, 'Gite', 'per_day_per_person', 1.2, 4, 0)").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Jean', 'Dupont')").run();
  db.prepare("INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES ('Canal', 1, 1)").run();
  const row = {
    id: 1, kind: 'reservation', clientId: 1, propertyId: 1, startDate: day(1), endDate: day(3), platform: 'Canal',
    adults: 3, touristTaxRate: 1.2, touristTaxTotal: 2.4, finalPrice: 600, totalPrice: 600,
    balanceAmount: 600, balancePaid: 1, balancePaidDate: day(2),
    complementAmount: 2.4, complementPaid: 1, complementPaidDate: day(2),
    platformGrossAmount: 600, platformPaidGuests: 2, platformPaidAdults: 2, touristTaxAddedGuestsAmount: 2.4, touristTaxAddedGuestsAdults: 1,
    ...stay,
  };
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO reservations (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
  return { db, model: financeModel.buildModel(db) };
}

test('rule 3 — remitting platform: once the complement is collected, a declaration row tells the commune the added guests alone', () => {
  const { model } = seedDeclaration();
  const { data } = model.getTouristTaxExtraction({ month });
  assert.equal(data.reservations.length, 1);
  assert.equal(data.reservations[0].taxAmount, 2.4);
  assert.equal(data.reservations[0].adults, 1);
  assert.equal(data.reservations[0].adultNights, 2);
  assert.equal(data.reservations[0].accommodationAmount, 0);
});

test('rule 3 — remitting platform: the declaration row carries no minor, the platform row has them (children, teens)', () => {
  const { model } = seedDeclaration({ children: 2, teens: 1, babies: 1 });
  const row = model.getTouristTaxExtraction({ month }).data.reservations[0];
  assert.equal(row.children, 0);
  assert.equal(row.adults, 1);
  assert.equal(row.adultNights, 2);
  assert.equal(row.taxAmount, 2.4);
  assert.equal(row.accommodationAmount, 0);
});

test('rule 3 — a remitted stay declared for its added guests alone IS one stay of ours: its tax, its adult-nights, its stay and its nights add up (root reading)', () => {
  const { model } = seedDeclaration({ children: 2, teens: 1, babies: 1 });
  const { data } = model.getTouristTaxExtraction({ month });
  assert.equal(data.reservations.length, 1);
  assert.equal(data.totals.taxAmount, 2.4);
  assert.equal(data.totals.adultNights, 2);
  assert.equal(data.totals.reservationsCount, 1);
  assert.equal(data.totals.rentedNights, data.reservations[0].nightsCount);
  assert.equal(data.byProperty[0].reservationsCount, 1);
  assert.equal(data.byProperty[0].nightsCount, data.reservations[0].nightsCount);
  assert.equal(data.byProperty[0].taxAmount, 2.4);
});

test('rule 3 — remitting platform: the complement not collected yet, nothing is declared', () => {
  const { model } = seedDeclaration({ complementPaid: 0, complementPaidDate: null });
  assert.equal(model.getTouristTaxExtraction({ month }).data.reservations.length, 0);
});

test('rule 3 — remitting platform, nobody added: the stay stays the platform\'s, not declared', () => {
  const { model } = seedDeclaration({ touristTaxAddedGuestsAmount: 0, touristTaxTotal: 0, complementAmount: 0 });
  assert.equal(model.getTouristTaxExtraction({ month }).data.reservations.length, 0);
});

test('rule 3 — remitting platform: the added row can be ticked, and a guest added after it gets a row of its own', () => {
  const { db, model } = seedDeclaration();
  const res = model.setTouristTaxDeclared({ reservationId: 1, declared: true });
  assert.equal(res.ok, true);
  db.prepare('UPDATE reservations SET touristTaxAddedGuestsAmount = 4.8, touristTaxTotal = 4.8, adults = 4, touristTaxAddedGuestsAdults = 2 WHERE id = 1').run();
  const { data } = model.getTouristTaxExtraction({ month });
  const [main, added] = [data.reservations.find((r) => !r.addedGuestsRow), data.reservations.find((r) => r.addedGuestsRow)];
  assert.equal(main.taxAmount, 2.4, 'the row declared keeps what it told');
  assert.equal(added.taxAmount, 2.4);
  assert.equal(added.adults, 1);
});

// A stated « taxe retenue par la plateforme » plus guests added since: the fiche's cascade must add up, live and stored.
const { summaryCascade, stayGross, storedWithheldTax } = require('../domains/pricing/utils/quoteHeadline');

test('rule 3 — remitting platform, withheld amount stated AND +1 adult: « Total du séjour » carries the added tax, the rows add up to the commission base', () => {
  const q = quote('remits', { adults: 3, platformTouristTaxAmount: 4.8 });
  const c = summaryCascade(q);
  assert.equal(q.platformTouristTaxWithheld, 4.8);
  assert.equal(c.grossTotal, 697.2, '650 + 4,80 withheld + 42,40 complement');
  assert.equal(Math.round((c.grossTotal - c.offeredTaxDeduction - c.onSiteTotal) * 100) / 100, c.commissionBase);
  const nobody = summaryCascade(quote('remits', { platformTouristTaxAmount: 4.8 }));
  assert.equal(nobody.grossTotal, 654.8, 'nobody added: unchanged');
});

test('rule 3 — remitting platform: the stored row reads the same cascade as the live quote (withheld kept next to the added tax)', () => {
  const q = quote('remits', { adults: 3, platformTouristTaxAmount: 4.8 });
  const row = {
    platformTouristTaxAmount: 4.8, touristTaxTotal: q.touristTaxTotal, touristTaxAddedGuestsAmount: q.touristTaxAddedGuestsAmount,
    finalPrice: q.finalPrice, endOfStayComplementAmount: 0,
  };
  assert.equal(storedWithheldTax(row), 4.8, 'the added tax is not a tax of the platform part');
  assert.equal(stayGross({ ...row, platformTouristTaxWithheld: storedWithheldTax(row) }), stayGross(q));
  assert.equal(storedWithheldTax({ ...row, touristTaxTotal: 7.2 }), null, 'a row with a tax of its own beyond the added one still says nothing of a withheld one');
});

test('rule 3 — remitting platform: the platform\'s struck part never holds the added guests', () => {
  assert.equal(quote('remits', { adults: 3 }).touristTaxPlatformAmount, 4.8, 'estimate 7,20 minus the added 2,40');
  assert.equal(quote('remits', { adults: 3, platformTouristTaxAmount: 4.5 }).touristTaxPlatformAmount, 4.5, 'the stated amount wins');
  assert.equal(quote('remits').touristTaxPlatformAmount, 4.8, 'nobody added: the whole estimate');
  assert.equal(quote('reversed', { adults: 3 }).touristTaxPlatformAmount, null, 'a platform that reverses the tax to us has no struck part');
});

test('rule 3 — remitting platform: the sold party\'s estimate is independent of the withheld box (empty, stated, stated 0)', () => {
  assert.equal(quote('remits', { adults: 3 }).touristTaxPlatformEstimate, 4.8, 'box empty');
  assert.equal(quote('remits', { adults: 3, platformTouristTaxAmount: 12 }).touristTaxPlatformEstimate, 4.8, 'box 12: still the estimate');
  assert.equal(quote('remits', { adults: 3, platformTouristTaxAmount: 0 }).touristTaxPlatformEstimate, 4.8, 'box 0: still the estimate');
  assert.equal(quote('reversed', { adults: 3 }).touristTaxPlatformEstimate, null, 'not offered: no estimate');
});
