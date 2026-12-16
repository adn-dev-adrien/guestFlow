const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing').__test;
const { shimReadViews } = require('./readViewsFixture');

// When the owner collects the tourist tax on a non-direct platform (toggle OFF in the property's
// iCal source, i.e. `collectsTouristTax = 0`), the tax is collected at check-in. Consequence on the
// engine's payment schedule:
//   - acompte + solde are derived from `finalPrice` (stay excl. tax).
//   - the tax lives in the `complementAmount` bucket — visible from save 1, not gated on
//     deposit/balance being paid.
//   - totalStayPrice still equals finalPrice + tax.
// Direct bookings are NOT changed: the tax stays baked into the balance (legacy behaviour).
// Spec: per-platform-tourist-tax-collection.md (rule "tax collected on arrival").

function createDb({ collectsTouristTax } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, 
      id INTEGER PRIMARY KEY, name TEXT NOT NULL,
      depositPercent REAL DEFAULT 30, depositDaysBefore INTEGER DEFAULT 30, balanceDaysBefore INTEGER DEFAULT 7,
      defaultCheckIn TEXT DEFAULT '15:00', defaultCheckOut TEXT DEFAULT '10:00',
      touristTaxPerDayPerPerson REAL DEFAULT 1.20, touristTaxMode TEXT DEFAULT 'per_day_per_person',
      touristTaxPercentage REAL DEFAULT 0, touristTaxDepartmentPercentage REAL DEFAULT 0, touristTaxFixedAmount REAL DEFAULT 0,
      basePriceIncludedGuests INTEGER DEFAULT 0, extraGuestPrice REAL DEFAULT 0
    );
    CREATE TABLE pricing_rules (
      id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL, label TEXT DEFAULT 'Standard',
      pricePerNight REAL NOT NULL DEFAULT 100, pricingMode TEXT NOT NULL DEFAULT 'fixed',
      progressiveTiers TEXT NOT NULL DEFAULT '[]', dateRanges TEXT NOT NULL DEFAULT '[]',
      color TEXT NOT NULL DEFAULT '#1976d2', startDate TEXT, endDate TEXT, minNights INTEGER DEFAULT 1
    );
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT NOT NULL, priceType TEXT DEFAULT 'per_stay', price REAL DEFAULT 0, optionProgressiveTiers TEXT DEFAULT '[]', autoOptionType TEXT, autoEnabled INTEGER DEFAULT 0, autoPricingMode TEXT DEFAULT 'fixed', autoFullNightThreshold TEXT);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, quantity INTEGER DEFAULT 0, price REAL DEFAULT 0, priceType TEXT DEFAULT 'per_stay', isComplex INTEGER DEFAULT 0, propertyIds TEXT DEFAULT '[]');
    CREATE TABLE property_resource_prices (propertyId INTEGER, resourceId INTEGER, price REAL, freeMinutes INTEGER DEFAULT 0, PRIMARY KEY (propertyId, resourceId));
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY, vatRate REAL NOT NULL DEFAULT 10);
    -- The tourist-tax mode is GLOBAL on platforms now (was per-property on ical_sources).
    CREATE TABLE platforms (
      id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL,
      collectsTouristTax INTEGER NOT NULL DEFAULT 1,
      touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1
    );
  `);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Tente')").run();
  db.prepare('INSERT INTO pricing_rules (id, propertyId, pricePerNight, minNights) VALUES (1, 1, 100, 1)').run();
  if (collectsTouristTax !== undefined) {
    // collects=0 → 'owner' (charged at arrival, we remit); collects=1 → 'platform' (offered).
    db.prepare('INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES (?, ?, ?)')
      .run('airbnb', collectsTouristTax ? 1 : 0, collectsTouristTax ? 1 : 0);
  }
  return db;
}

// 2 nights × 2 adults × 1.20€ = 4.80€ tax. 2 nights × 100€ = 200€ stay. depositPercent = 30.
const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-12',
  checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false,
};

test('non-direct owner-collect → tax goes to complement; whole net on solde (no acompte on platforms)', () => {
  // accounting-platform-commission-and-no-deposit.md §3.3: platform reservations have
  // depositAmount = 0; the whole pre-arrival amount lands on the balance.
  const db = createDb({ collectsTouristTax: false });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });

  assert.equal(q.touristTaxOfferedByPlatform, false);
  assert.equal(q.touristTaxCollectedOnArrival, true);
  assert.equal(q.finalPrice, 200);
  assert.equal(q.touristTaxTotal, 4.80);
  assert.equal(q.totalStayPrice, 204.80);

  // Schedule on platform: 0 acompte, 200 solde (= finalPrice, since tax is collected on arrival),
  // 4.80 complement (= the tax).
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 4.80);
  // Sanity: deposit + balance + complement = totalStayPrice.
  assert.equal(q.depositAmount + q.balanceAmount + q.complementAmount, q.totalStayPrice);
  db.close();
});

test('direct booking is UNCHANGED → tax stays in balance, complement = 0', () => {
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'direct' });

  assert.equal(q.touristTaxOfferedByPlatform, false);
  assert.equal(q.touristTaxCollectedOnArrival, false);
  assert.equal(q.touristTaxTotal, 4.80);
  assert.equal(q.totalStayPrice, 204.80);
  // specs/tourist-tax/tourist-tax-on-solde.md — the acompte is 30% of the ACCOMMODATION only (200 → 60); the whole
  // tourist tax (4.80) rides on the solde: 140 accommodation remainder + 4.80 = 144.80.
  assert.equal(q.depositAmount, 60.00);
  assert.equal(q.balanceAmount, 144.80);
  assert.equal(q.complementAmount, 0);
  assert.equal(q.depositAmount + q.balanceAmount, 204.80); // conservation
  db.close();
});

test('direct + manual deposit override → clamped to ACCOMMODATION, tax still 100% on solde', () => {
  // specs/tourist-tax/tourist-tax-on-solde.md — the operator overrides the acompte to 250€, but the accommodation
  // pre-arrival is only 200€. The override is clamped to 200 (the tax never leaks into the acompte);
  // the balance then carries the full tax (4.80) on top of whatever accommodation is left (here 0).
  const db = createDb();
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'direct', depositAmountOverride: 250 });

  assert.equal(q.accommodationPreArrival, 200);
  assert.equal(q.depositAmount, 200.00);          // clamped to accommodation, NOT 204.80
  assert.equal(q.balanceAmount, 4.80);            // only the tax remains on the solde
  assert.equal(q.depositAmount + q.balanceAmount, 204.80);
  db.close();
});

test('non-direct platform-collect → tax = 0, single solde encaissement (no acompte on platforms)', () => {
  // §3.3: same no-acompte rule applies regardless of who collects the tax.
  const db = createDb({ collectsTouristTax: true });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });

  assert.equal(q.touristTaxOfferedByPlatform, true);
  assert.equal(q.touristTaxCollectedOnArrival, false);
  assert.equal(q.touristTaxTotal, 0);
  assert.equal(q.totalStayPrice, 200);
  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 0);
  db.close();
});

test('non-direct owner-collect with depositPaid is overridden → no acompte on platforms', () => {
  // Even when the caller passes depositPaid + depositAmount (e.g. legacy form payload), the
  // engine forces depositAmount = 0 because the platform rule wins. §3.3 rule 5.
  const db = createDb({ collectsTouristTax: false });
  const q = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    platform: 'airbnb',
    depositPaid: true,
    depositAmount: 60,
  });

  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 4.80);
  db.close();
});

test('non-direct owner-collect with complementPaid → complement frozen to stored value', () => {
  // Legacy form payload may still carry depositPaid + depositAmount on a platform; the
  // engine overrides depositAmount = 0 (§3.3). The complementPaid freeze still applies on
  // the stored complementAmount, independently of the deposit clear.
  const db = createDb({ collectsTouristTax: false });
  const q = calculateReservationQuote({
    ...BASE_INPUTS,
    db,
    platform: 'airbnb',
    depositPaid: true,
    balancePaid: true,
    depositAmount: 60,
    balanceAmount: 140,
    complementPaid: true,
    complementAmount: 4.80,
  });

  assert.equal(q.depositAmount, 0);
  assert.equal(q.balanceAmount, 200);
  assert.equal(q.complementAmount, 4.80);
  db.close();
});

test('owner-collect platform — net perçu EXCLUDES the on-arrival tourist tax (écart bug fix)', () => {
  // specs/platforms/platform-payment-entry.md — for a platform that does NOT collect the tax (we charge it at
  // check-in → it lives in the complement), the platform settles only the PRE-ARRIVAL amount. The
  // « net perçu » must be `preArrival − commission`, NOT `totalStayPrice − commission`. Otherwise the
  // « Paiement plateforme » reconciliation always shows an écart equal to the tourist tax.
  const db = createDb({ collectsTouristTax: false });
  const q = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb', platformCommissionAmount: 61 });

  assert.equal(q.touristTaxCollectedOnArrival, true);
  assert.equal(q.totalStayPrice, 204.80);          // 200 stay + 4.80 tax
  assert.equal(q.complementAmount, 4.80);          // the tax is collected by us on arrival
  assert.equal(q.balanceAmount, 200);              // pre-arrival = what the platform settles
  // The platform never pays the 4.80 tax → net = 200 − 61 = 139 (NOT 204.80 − 61 = 143.80).
  assert.equal(q.platformNetReceivedAmount, 139);
  db.close();
});
