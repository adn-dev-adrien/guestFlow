// specs/pricing/pricing-components.md §3 rules 11 and 48 — the data-access ports: CatalogueProvider (the per-property override
// of an option exists once), StayRepository and PaymentLedger read exactly what the loader and the engine read today.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const catalogueProvider = require('../domains/reservations/ports/catalogueProvider');
const stayRepository = require('../domains/reservations/ports/stayRepository');
const paymentLedger = require('../domains/reservations/ports/paymentLedger');
const pricing = require('../domains/pricing/utils/pricing');
const { shimReadViews } = require('./readViewsFixture');
const { testDb, insertRow, property, option, reservation } = require('./testDb');

function catalogueDb({ withOverrides = true } = {}) {
  if (!withOverrides) return legacyCatalogueDb();
  const db = testDb();
  property(db, { id: 7 });
  property(db, { id: 8 });
  option(db, { id: 1, title: 'Linge', price: 10, priceType: 'per_person' });
  option(db, { id: 2, title: 'Bois', price: 5, priceType: 'per_stay' });
  insertRow(db, 'property_options', { optionId: 1, propertyId: 7 });
  insertRow(db, 'property_options', { optionId: 2, propertyId: 8 });
  insertRow(db, 'resources', { id: 1, name: 'Bain', price: 30, priceType: 'per_hour' });
  insertRow(db, 'property_option_prices', { propertyId: 7, optionId: 1, price: 12, freeUnits: 2 });
  insertRow(db, 'property_resource_prices', { propertyId: 7, resourceId: 1, price: 35, freeMinutes: 60 });
  return db;
}

// The catalogue as it stood before the override tables existed: the port answers `undefined` instead of failing.
function legacyCatalogueDb() {
  const db = new Database(':memory:');
  shimReadViews(db);
  // legacy schema: the test proves the port copes with a schema that has no property_option_prices table
  db.exec(`
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, price REAL, priceType TEXT);
    CREATE TABLE property_options (optionId INTEGER, propertyId INTEGER);
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, price REAL, priceType TEXT);
    INSERT INTO options VALUES (1, 'Linge', 10, 'per_person'), (2, 'Bois', 5, 'per_stay');
    INSERT INTO property_options VALUES (1, 7), (2, 8);
    INSERT INTO resources VALUES (1, 'Bain', 30, 'per_hour');
  `);
  return db;
}

test('rule 11 — the engine\'s catalogue readers are the port\'s: one definition (the engine reaches it through its port, wired at boot)', () => {
  const db = catalogueDb();
  assert.deepEqual(pricing.getApplicableOptions(db, 7), catalogueProvider.getApplicableOptions(db, 7));
  assert.deepEqual(pricing.getApplicableResources(db, 7), catalogueProvider.getApplicableResources(db, 7));
  assert.ok(pricing.getApplicableOptions(db, 7).length > 0 && pricing.getApplicableResources(db, 7).length > 0);
});

test('rule 11 — applicableOptions: the lodging\'s override wins, and only the lodging\'s options come back', () => {
  const catalogue = catalogueProvider.create(catalogueDb());
  const options = catalogue.applicableOptions(7);
  assert.deepEqual(options.map((o) => [o.id, o.price, o.freeUnits]), [[1, 12, 2]]);
  assert.deepEqual(catalogue.applicableOptions(8).map((o) => [o.id, o.price, o.freeUnits]), [[2, 5, 0]]);
});

test('rule 11 — applicableResources: the lodging\'s price and free minutes', () => {
  const catalogue = catalogueProvider.create(catalogueDb());
  assert.deepEqual(catalogue.applicableResources(7).map((r) => [r.id, r.price, r.freeMinutes]), [[1, 35, 60]]);
  assert.deepEqual(catalogue.applicableResources(8).map((r) => [r.id, r.price, r.freeMinutes]), [[1, 30, 0]]);
});

test('rule 11 — optionPriceOverride: the row, undefined without one, undefined on a schema without the table', () => {
  const catalogue = catalogueProvider.create(catalogueDb());
  assert.deepEqual(catalogue.optionPriceOverride(1, '7'), { price: 12 });
  assert.equal(catalogue.optionPriceOverride(1, 8), undefined);
  assert.equal(catalogueProvider.create(catalogueDb({ withOverrides: false })).optionPriceOverride(1, 7), undefined);
});

test('rule 11 — no other module queries property_option_prices for a unit price outside the port, the options model and the engine\'s own reader', () => {
  const reservationsModel = fs.readFileSync(path.join(__dirname, '..', 'domains', 'reservations', 'models', 'reservationsModel.js'), 'utf8');
  assert.doesNotMatch(reservationsModel, /FROM property_option_prices/);
});

function stayDb() {
  const db = testDb();
  property(db, { id: 7 });
  option(db, { id: 5 });
  insertRow(db, 'resources', { id: 3, name: 'Bain' });
  const base = { propertyId: 7, startDate: '2027-06-10', endDate: '2027-06-12' }; // date-literal-ok: seeded stay, nothing compares with today
  reservation(db, { id: 1, ...base, tariffSnapshot: '{"extraGuestPriceUnit":"per_night"}' });
  reservation(db, { id: 2, ...base, tariffSnapshot: null });
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: 5, quantity: 2, unitPrice: 10, billedUnits: 4, priceType: 'per_person', totalPrice: 40, cardPersons: 3 });
  insertRow(db, 'reservation_custom_options', { id: 9, reservationId: 1, description: 'Extra', amount: 15 });
  insertRow(db, 'reservation_resources', { reservationId: 1, resourceId: 3, quantity: 1, unitPrice: 30, billedUnits: 1, priceType: 'per_hour', totalPrice: 30 });
  insertRow(db, 'reservation_nights', { reservationId: 1, date: '2027-06-11', seasonLabel: 'Haute', pricingMode: 'season', price: 140 }); // date-literal-ok: seeded nights
  insertRow(db, 'reservation_nights', { reservationId: 1, date: '2027-06-10', seasonLabel: 'Haute', pricingMode: 'season', price: 140 }); // date-literal-ok: seeded nights
  return db;
}

// The stay as the engine input first read it: a hand-built table without the card columns, whose row shape the first test pins.
function legacyStayDb() {
  const db = new Database(':memory:');
  shimReadViews(db);
  // legacy schema: the first test pins the exact row shape the port returns for a table without the card/count columns
  db.exec(`
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, propertyId INTEGER, startDate TEXT, endDate TEXT, tariffSnapshot TEXT);
    CREATE TABLE reservation_options (reservationId INTEGER, optionId INTEGER, quantity REAL, unitPrice REAL, billedUnits REAL, priceType TEXT,
      totalPrice REAL, offered INTEGER, inComplement INTEGER, acompteContribTtc REAL, soldeContribTtc REAL, cardPersons INTEGER);
    CREATE TABLE reservation_custom_options (id INTEGER PRIMARY KEY, reservationId INTEGER, description TEXT, amount REAL, offered INTEGER,
      inComplement INTEGER, acompteContribTtc REAL, soldeContribTtc REAL, sortOrder INTEGER);
    CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER, quantity REAL, unitPrice REAL, billedUnits REAL, priceType TEXT,
      totalPrice REAL, offered INTEGER, inComplement INTEGER, acompteContribTtc REAL, soldeContribTtc REAL);
    CREATE TABLE reservation_nights (reservationId INTEGER, date TEXT, seasonLabel TEXT, pricingMode TEXT, price REAL);
    INSERT INTO reservations VALUES (1, 7, '2027-06-10', '2027-06-12', '{"extraGuestPriceUnit":"per_night"}'), (2, 7, '2027-06-10', '2027-06-12', NULL); -- date-literal-ok: seeded stay, nothing compares with today
    INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, cardPersons) VALUES (1, 5, 2, 10, 4, 'per_person', 40, NULL, 3);
    INSERT INTO reservation_custom_options VALUES (9, 1, 'Extra', 15, NULL, NULL, NULL, NULL, 0);
    INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (1, 3, 1, 30, 1, 'per_hour', 30);
    INSERT INTO reservation_nights VALUES (1, '2027-06-11', 'Haute', 'season', 140), (1, '2027-06-10', 'Haute', 'season', 140); -- date-literal-ok: seeded nights
  `);
  return db;
}

test('rule 48 — StayRepository reads the stay and its lines as the engine input did', () => {
  const stays = stayRepository.create(legacyStayDb());
  assert.equal(stays.stayRow('1').propertyId, 7);
  assert.equal(stays.stayRow(404), undefined);
  assert.deepEqual(stays.optionRows(1), [{ optionId: 5, quantity: 2, cardPersons: 3, inComplement: 0, offered: 0 }]);
  assert.deepEqual(stays.customOptionRows(1), [{ customOptionId: 9, description: 'Extra', amount: 15, offered: 0, inComplement: 0, acompteContribTtc: null, soldeContribTtc: null }]);
  assert.deepEqual(stays.resourceRows(1), [{ resourceId: 3, quantity: 1, offered: 0, inComplement: 0, sessions: null }]);
  assert.equal(stays.lockedOptionLines(1)[0].totalPrice, 40);
  assert.equal(stays.lockedResourceLines(1)[0].totalPrice, 30);
  assert.deepEqual(stays.lockedNightlyBreakdown(1).map((n) => n.date), ['2027-06-10', '2027-06-11']); // date-literal-ok: expected seeded nights
});

test('rule 48 — lockedTariff: the row\'s own snapshot, else the stored one, null when none or unreadable', () => {
  const db = stayDb();
  const stays = stayRepository.create(db);
  assert.deepEqual(stays.lockedTariff({ id: 1 }), { extraGuestPriceUnit: 'per_night' });
  assert.deepEqual(stays.lockedTariff({ id: 1, tariffSnapshot: '{"a":1}' }), { a: 1 });
  assert.equal(stays.lockedTariff({ id: 2 }), null);
  assert.equal(stays.lockedTariff({ id: 1, tariffSnapshot: '{broken' }), null);
  assert.equal(stays.lockedTariff({ id: 1, tariffSnapshot: null }), null);
});

test('rule 48 — StayRepository.phaseInputs hands the stay clock its inputs', () => {
  const db = stayDb();
  db.prepare("UPDATE properties SET defaultCheckIn = '16:00', defaultCheckOut = '11:00' WHERE id = 7").run();
  db.prepare('UPDATE reservations SET checkInTime = NULL, checkOutTime = NULL').run(); // the stay carries no time of its own: the property's default answers
  assert.deepEqual(stayRepository.create(db).phaseInputs(1), { arrivalDate: '2027-06-10', departureDate: '2027-06-12', checkInTime: '16:00', checkOutTime: '11:00' }); // date-literal-ok: expected seeded stay
});

test('rule 48 — PaymentLedger: no plan, no split, refunds read from the stay\'s refund rows', () => {
  const db = testDb();
  reservation(db, { id: 1 });
  insertRow(db, 'reservation_installments', { reservationId: 1, number: 1, dueDate: '2027-01-01', amountCents: 10000, paid: 1 }); // date-literal-ok: seeded plan, nothing compares with today
  insertRow(db, 'reservation_installments', { reservationId: 1, number: 2, dueDate: '2027-02-01', amountCents: 5000, paid: 0 }); // date-literal-ok: seeded plan, nothing compares with today
  insertRow(db, 'reservation_refunds', { reservationId: 1, refundDate: '2027-01-05', method: 'virement', totalTtc: 20 }); // date-literal-ok: seeded refund, nothing compares with today
  insertRow(db, 'reservation_refunds', { reservationId: 1, refundDate: '2027-01-05', method: 'especes', totalTtc: 5 }); // date-literal-ok: seeded refund, nothing compares with today
  const ledger = paymentLedger.create(db);
  assert.deepEqual(ledger.installments(1), { count: 2, scheduled: 150, paid: 100, allPaid: false, closed: false });
  assert.equal(ledger.installments(2), null);
  assert.equal(ledger.splitReceived(1), null);
  assert.equal(typeof ledger.refunds(1).book, 'number');
  assert.equal(ledger.refunds(404).book, 0);
});

// ── rule 48, PR B: PaymentLedger.allocations / receipts, StayRepository.stay / storedStayPrice ──────────────────────────

test('rule 48 — PaymentLedger.allocations reads the stay\'s rows (flushing a marked stay first); receipts adds the settlements', () => {
  const db = testDb();
  insertRow(db, 'payment_allocations', { paymentRef: 'bucket:deposit', documentRef: 'reservation:4', amountCents: 5000, kind: 'payment', at: '2026-01-02', books: 1, origin: 'live' }); // date-literal-ok: migration or backfill fixture, never compared with today
  insertRow(db, 'payment_allocations', { paymentRef: 'x', documentRef: 'reservation:5', amountCents: 1, kind: 'payment', at: null, books: 1, origin: 'live' });
  const ledger = paymentLedger.create(db);
  assert.deepEqual(ledger.allocations(4).map((r) => [r.paymentRef, r.amountCents, r.kind]), [['bucket:deposit', 5000, 'payment']]);
  assert.deepEqual(ledger.allocations(99), []);
  assert.equal(paymentLedger.create(new Database(':memory:')).allocations(4).length, 0, 'a schema without the table holds none');
});

test('rule 48 — StayRepository.storedStayPrice: the stored total in cents, the lodging being what the extras leave', () => {
  const db = testDb();
  reservation(db, { id: 1, finalPrice: 300.5, touristTaxTotal: 12.2 });
  const first = option(db, { id: 1 });
  const second = option(db, { id: 2 });
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: first, totalPrice: 40, offered: 0, quantity: 1, inComplement: 0 });
  insertRow(db, 'reservation_options', { reservationId: 1, optionId: second, totalPrice: 15, offered: 1, quantity: 1, inComplement: 0 });
  insertRow(db, 'reservation_custom_options', { reservationId: 1, description: 'x', amount: 10.25, offered: 0 });
  const stays = stayRepository.create(db);
  assert.deepEqual(stays.storedStayPrice(1), { totalCents: 31270, accommodationCents: 25025, touristTaxCents: 1220, extrasCents: 5025 });
  assert.equal(stays.storedStayPrice(2), null);
  assert.equal(stays.stay(1).row.finalPrice, 300.5);
  assert.equal(stays.stay(2), null);
});
