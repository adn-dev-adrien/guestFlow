const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const devisModel = require('../domains/devis/models/devisModel');
const { shimReadViews } = require('./readViewsFixture');

// Post-fusion: devis are reservations(kind='devis'); lines live in the reservation_* children.
const DDL = `
  CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, 
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, defaultCheckIn TEXT DEFAULT '15:00', defaultCheckOut TEXT DEFAULT '10:00',
    defaultCautionAmount REAL DEFAULT 0, cleaningHours REAL DEFAULT 3, depositPercent REAL DEFAULT 30, depositDaysBefore INTEGER DEFAULT 0, balanceDaysBefore INTEGER DEFAULT 0
  );
  CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT, phone TEXT, address TEXT, email TEXT);
  CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, priceType TEXT, price REAL, autoOptionType TEXT, autoFullNightThreshold TEXT);
  CREATE TABLE resources (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, quantity INTEGER DEFAULT 1, priceType TEXT, price REAL);
  CREATE TABLE reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'reservation',
    devisNumber TEXT, devisStatus TEXT, validUntil TEXT, convertedReservationId INTEGER,
    propertyId INTEGER, clientId INTEGER, startDate TEXT, endDate TEXT,
    adults INTEGER, children INTEGER, teens INTEGER, babies INTEGER, singleBeds INTEGER, doubleBeds INTEGER, babyBeds INTEGER,
    checkInTime TEXT, checkOutTime TEXT, platform TEXT, totalPrice REAL, touristTaxRate REAL, touristTaxTotal REAL,
    discountPercent REAL, customPrice REAL, finalPrice REAL, depositAmount REAL, depositDueDate TEXT, depositPaid INTEGER DEFAULT 0,
    balanceAmount REAL, balanceDueDate TEXT, balancePaid INTEGER DEFAULT 0, cautionAmount REAL, notes TEXT, sourceType TEXT,
    requestOrigin TEXT,
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE reservation_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER, quantity REAL, unitPrice REAL, billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0);
  CREATE TABLE reservation_custom_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, description TEXT, amount REAL, offered INTEGER DEFAULT 0, sortOrder INTEGER DEFAULT 0);
  CREATE TABLE reservation_resources (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, resourceId INTEGER, quantity REAL, unitPrice REAL, billedUnits REAL, priceType TEXT, totalPrice REAL, offered INTEGER DEFAULT 0);
  CREATE TABLE reservation_nights (reservationId INTEGER, date TEXT, seasonLabel TEXT, pricingMode TEXT, price REAL);
  CREATE TABLE reservation_history (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, eventType TEXT, changedFields TEXT, createdAt TEXT);
  -- specs/devis/devis-pdf-and-tourist-tax-fixes.md §3.3 + §3.2 — devis create reads these.
  CREATE TABLE property_option_defaults (propertyId INTEGER NOT NULL, optionId INTEGER NOT NULL, offered INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (propertyId, optionId));
  CREATE TABLE app_settings (id INTEGER PRIMARY KEY, quoteValidityDays INTEGER NOT NULL DEFAULT 30);
  INSERT INTO app_settings (id, quoteValidityDays) VALUES (1, 30);
`;

function freshModel() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  db.generateDevisNumber = () => 'D-TEST-001';
  db.prepare('INSERT INTO properties (id, name, depositPercent) VALUES (1, ?, 30)').run('Villa A');
  db.prepare('INSERT INTO clients (id, firstName, lastName, phone) VALUES (1, ?, ?, ?)').run('Jean', 'Dupont', '0612345678');
  db.prepare('INSERT INTO options (id, title, priceType, price) VALUES (1, ?, ?, ?)').run('Ménage', 'per_stay', 80);
  db.prepare('INSERT INTO resources (id, name, priceType, price) VALUES (1, ?, ?, ?)').run('Vélo', 'per_stay', 10);
  return { model: devisModel.buildModel(db), db };
}

function insertDevis(db, overrides = {}) {
  const d = {
    devisNumber: 'D-1', propertyId: 1, clientId: 1, devisStatus: 'draft', startDate: '2099-06-01', endDate: '2099-06-04',
    finalPrice: 400, touristTaxTotal: 30, ...overrides,
  };
  const info = db.prepare(`
    INSERT INTO reservations (kind, devisNumber, propertyId, clientId, devisStatus, startDate, endDate, finalPrice, touristTaxTotal)
    VALUES ('devis', @devisNumber, @propertyId, @clientId, @devisStatus, @startDate, @endDate, @finalPrice, @touristTaxTotal)
  `).run(d);
  return Number(info.lastInsertRowid);
}

test('findById enriches with lines, client, property and payment schedule', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 80, 1, ?, 80)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_custom_options (reservationId, description, amount, sortOrder) VALUES (?, ?, 25, 0)').run(id, 'Extra');
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 10, 1, ?, 10)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_nights (reservationId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, ?, ?)').run(id, '2099-06-01', 'Standard', 'fixed', 100);

  const full = model.findById(id);
  assert.equal(full.options.length, 2); // option + custom option
  assert.equal(full.resources.length, 1);
  assert.equal(full.nights.length, 1);
  assert.equal(full.client.firstName, 'Jean');
  assert.equal(full.property.name, 'Villa A');
  // schedule: (400 + 30) * 30% = 129 deposit
  assert.equal(full.depositAmount, 129);
  assert.equal(full.balanceAmount, 301);
  assert.equal(model.findById(9999), null);
});

test('updateStatus validates, records history, and blocks converted devis', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  const res = model.updateStatus(id, 'sent');
  assert.equal(res.ok, true);
  assert.equal(res.data.status, 'sent');
  assert.equal(model.getHistory(id).length, 1); // status change recorded

  assert.equal(model.updateStatus(id, 'bogus').status, 400);
  assert.equal(model.updateStatus(9999, 'sent').status, 404);

  db.prepare("UPDATE reservations SET devisStatus = 'converted' WHERE id = ?").run(id);
  assert.equal(model.updateStatus(id, 'sent').status, 400);
});

test('remove deletes / 404', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  assert.equal(model.remove(9999).status, 404);
  assert.equal(model.remove(id).ok, true);
  assert.equal(model.findById(id), null);
});

test('convertToReservation copies lines, marks converted, blocks double conversion', () => {
  const { model, db } = freshModel();
  const id = insertDevis(db);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 80, 1, ?, 80)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 10, 1, ?, 10)').run(id, 'per_stay');
  db.prepare('INSERT INTO reservation_history (reservationId, eventType, changedFields, createdAt) VALUES (?, ?, ?, ?)').run(id, 'create', '[]', '2026-05-01 10:00:00');

  const result = model.convertToReservation(id);
  assert.equal(result.ok, true);
  const reservationId = result.data.reservationId;
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_options WHERE reservationId = ?').get(reservationId).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_resources WHERE reservationId = ?').get(reservationId).c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_history WHERE reservationId = ?').get(reservationId).c, 1);
  assert.equal(db.prepare("SELECT kind FROM reservations WHERE id = ?").get(reservationId).kind, 'reservation');
  const devisRow = db.prepare('SELECT devisStatus, convertedReservationId FROM reservations WHERE id = ?').get(id);
  assert.equal(devisRow.devisStatus, 'converted');
  assert.equal(devisRow.convertedReservationId, reservationId);

  assert.equal(model.convertToReservation(id).status, 400); // already converted
});

test('convertFromReservation creates a devis copying the reservation lines', () => {
  const { model, db } = freshModel();
  const rid = db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, finalPrice) VALUES ('reservation', 1, 1, ?, ?, 400)").run('2099-06-01', '2099-06-04').lastInsertRowid;
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice) VALUES (?, 1, 1, 80, 1, ?, 80)').run(rid, 'per_stay');
  db.prepare('INSERT INTO reservation_nights (reservationId, date, seasonLabel, pricingMode, price) VALUES (?, ?, ?, ?, ?)').run(rid, '2099-06-01', 'Standard', 'fixed', 100);

  const result = model.convertFromReservation(rid);
  assert.equal(result.status, 201);
  assert.equal(result.data.devisNumber, 'D-TEST-001');
  assert.equal(result.data.options.length, 1);
  assert.equal(result.data.nights.length, 1);
});

// specs/site/public-api.md follow-up — devis list can filter by origin (public = WordPress booking
// requests created with requestOrigin='public'; internal = everything else).
test('list filters by requestOrigin (public / internal)', () => {
  const { model, db } = freshModel();
  const mk = (origin) => db.prepare(
    "INSERT INTO reservations (kind, devisNumber, devisStatus, propertyId, clientId, startDate, endDate, finalPrice, requestOrigin) VALUES ('devis','D','draft',1,1,'2099-06-01','2099-06-04',300,?)",
  ).run(origin).lastInsertRowid;
  const pub = mk('public');
  const intA = mk(null);
  const intB = mk('internal-ish-nonpublic'); // any non-'public' value counts as internal

  const all = model.list({});
  assert.equal(all.length, 3);

  const publics = model.list({ requestOrigin: 'public' });
  assert.deepEqual(publics.map((d) => d.id), [pub]);

  const internals = model.list({ requestOrigin: 'internal' }).map((d) => d.id).sort((a, b) => a - b);
  assert.deepEqual(internals, [intA, intB].sort((a, b) => a - b));
});
