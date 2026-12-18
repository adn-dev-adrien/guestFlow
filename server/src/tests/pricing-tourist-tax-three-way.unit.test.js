const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateReservationQuote, isTouristTaxRemittedByOwner } = require('../domains/pricing/utils/pricing').__test;
const Database = require('better-sqlite3');
const { shimReadViews } = require('./readViewsFixture');
const { testDb, insertRow } = require('./testDb');

// specs/tourist-tax/per-platform-tourist-tax-three-way.md — the per-platform tourist-tax handling is two
// orthogonal booleans on `ical_sources`:
//   collectsTouristTax           = is the tax charged to the guest BY US? (1 = offered, 0 = at arrival)
//   touristTaxRemittedByPlatform = does the PLATFORM remit it to the commune? (1 = yes, 0 = we do)
// → three valid states: platform (1,1), platform_reversed (1,0), owner (0,0). `isTouristTaxRemitted-
//   ByOwner` answers "do WE remit?" (→ Suivi + 46710000 accounting line).

function createDb(sources = []) {
  const db = testDb();
  insertRow(db, 'app_settings', { id: 1, vatRate: 10 });
  insertRow(db, 'properties', { id: 1, name: 'Tente', touristTaxPerDayPerPerson: 1.20 }); // the hand table defaulted touristTaxPerDayPerPerson to 1.20; the real default is 0
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, minNights: 1 });
  const insPlatform = db.prepare('INSERT INTO platforms (name, collectsTouristTax, touristTaxRemittedByPlatform) VALUES (?, ?, ?)');
  const insSource = db.prepare('INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel) VALUES (1, ?, ?, ?, ?)');
  for (const s of sources) {
    const label = s.platformLabel || s.platformKey;
    insPlatform.run(label, s.collects, s.remitted);
    insSource.run(label, `https://ical.test/${label}`, s.platformKey, label); // bridge so the hyphenated key also resolves
  }
  return db;
}

const BASE_INPUTS = {
  propertyId: 1,
  startDate: '2026-07-10',
  endDate: '2026-07-12', // 2 nights
  checkInTime: '15:00', checkOutTime: '10:00',
  adults: 2, children: 0, teens: 0, babies: 0,
  selectedOptions: [], customOptions: [], selectedResources: [],
  discountPercent: 0, customPrice: '',
  depositPaid: false, balancePaid: false,
};

// ── isTouristTaxRemittedByOwner resolver ──────────────────────────────────────────────────────

test('direct → we always remit', () => {
  const db = createDb();
  assert.equal(isTouristTaxRemittedByOwner(db, 1, 'direct'), true);
  db.close();
});

test('platform (collects + remits to commune) → we do NOT remit', () => {
  const db = createDb([{ platformKey: 'airbnb', collects: 1, remitted: 1 }]);
  assert.equal(isTouristTaxRemittedByOwner(db, 1, 'airbnb'), false);
  db.close();
});

test('platform_reversed (collects then reverses to us) → we remit', () => {
  const db = createDb([{ platformKey: 'expedia', collects: 1, remitted: 0 }]);
  assert.equal(isTouristTaxRemittedByOwner(db, 1, 'expedia'), true);
  db.close();
});

test('owner (we collect at arrival) → we remit', () => {
  const db = createDb([{ platformKey: 'booking', collects: 0, remitted: 0 }]);
  assert.equal(isTouristTaxRemittedByOwner(db, 1, 'booking'), true);
  db.close();
});

test('no matching source → default to "platform handles it" (we do NOT remit)', () => {
  const db = createDb();
  assert.equal(isTouristTaxRemittedByOwner(db, 1, 'airbnb'), false);
  db.close();
});

test('match is case-insensitive on platformKey AND platformLabel', () => {
  const db = createDb([{ platformKey: 'g-tes-de-france', platformLabel: 'GitesDeFrance', collects: 1, remitted: 0 }]);
  for (const p of ['g-tes-de-france', 'G-TES-DE-FRANCE', 'GitesDeFrance', 'gitesdefrance']) {
    assert.equal(isTouristTaxRemittedByOwner(db, 1, p), true, p);
  }
  db.close();
});

test('missing ical_sources table → defensive default (we do NOT remit, no crash)', () => {
  // legacy schema: the subject is a database that has no ical_sources table
  const db = new Database(':memory:');
  shimReadViews(db);
  assert.equal(isTouristTaxRemittedByOwner(db, 1, 'airbnb'), false);
  db.close();
});

// ── quote.touristTaxRemittedByOwner + schedule parity ─────────────────────────────────────────

test('quote exposes touristTaxRemittedByOwner for the four cases', () => {
  const db = createDb([
    { platformKey: 'airbnb', collects: 1, remitted: 1 },   // platform
    { platformKey: 'expedia', collects: 1, remitted: 0 },  // platform_reversed
    { platformKey: 'booking', collects: 0, remitted: 0 },  // owner
  ]);
  const direct = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'direct' });
  const platform = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });
  const reversed = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'expedia' });
  const owner = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'booking' });

  assert.equal(direct.touristTaxRemittedByOwner, true);
  assert.equal(platform.touristTaxRemittedByOwner, false);
  assert.equal(reversed.touristTaxRemittedByOwner, true);
  assert.equal(owner.touristTaxRemittedByOwner, true);
  db.close();
});

test('platform (case 2) is OFFERED; platform_reversed (case 1) is CHARGED in the balance', () => {
  const db = createDb([
    { platformKey: 'airbnb', collects: 1, remitted: 1 },   // platform → remits to commune itself
    { platformKey: 'expedia', collects: 1, remitted: 0 },  // platform_reversed → reverses to us
  ]);
  const platform = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'airbnb' });
  const reversed = calculateReservationQuote({ ...BASE_INPUTS, db, platform: 'expedia' });

  // Case 2: OFFERED — the platform remits it to the commune; absent from our books.
  assert.equal(platform.touristTaxOfferedByPlatform, true);
  assert.equal(platform.touristTaxTotal, 0);
  assert.equal(platform.touristTaxReversedByPlatform, false);
  assert.equal(platform.totalStayPrice, platform.finalPrice); // no tax in the total

  // Case 1: CHARGED — the real tax is billed and sits in the BALANCE (the platform pays it to us with
  // the settlement). Not offered, not collected at arrival; it shows on the fiche + the « Taxe de séjour » page.
  assert.equal(reversed.touristTaxOfferedByPlatform, false);
  assert.equal(reversed.touristTaxTotal, 4.80); // 2 adults × 2 nights × 1.20
  assert.equal(reversed.touristTaxCollectedOnArrival, false);
  assert.equal(reversed.touristTaxReversedByPlatform, true);
  assert.equal(reversed.touristTaxRemittedByOwner, true);
  assert.equal(reversed.totalStayPrice, reversed.finalPrice + 4.80);
  assert.equal(reversed.balanceAmount, platform.balanceAmount + 4.80); // tax rides the balance (deposit=0 on platforms)
  assert.equal(reversed.complementAmount, 0);
  db.close();
});
